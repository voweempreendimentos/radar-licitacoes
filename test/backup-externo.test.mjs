// Backup externo (compatível com S3): assinatura conferida com o exemplo oficial da AWS e envio/limpeza contra um servidor falso local.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
const ext = await import('../lib/backup-externo.js');

test('assinatura SigV4: confere com o exemplo oficial da documentação da AWS (GET Object com Range)', () => {
  const h = ext.assinar({ metodo: 'GET', caminho: '/test.txt', consulta: '', hashCorpo: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    cabecalhos: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
    regiao: 'us-east-1', chave: 'AKIAIOSFODNN7EXAMPLE', segredo: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', agora: new Date('2013-05-24T00:00:00Z') });
  assert.match(h.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  assert.match(h.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,/);
});

test('configuração: só vale com endereço, bucket e chaves; prefixo ganha a barra final', () => {
  assert.equal(ext.configuracao({}).ok, false);
  assert.equal(ext.configuracao({ BACKUP_S3_ENDPOINT: 'https://x.r2.cloudflarestorage.com', BACKUP_S3_BUCKET: 'b', BACKUP_S3_KEY_ID: 'k' }).ok, false);
  const c = ext.configuracao({ BACKUP_S3_ENDPOINT: 'https://x.r2.cloudflarestorage.com/', BACKUP_S3_BUCKET: 'b', BACKUP_S3_KEY_ID: 'k', BACKUP_S3_SECRET: 's', BACKUP_S3_PREFIXO: 'meu' });
  assert.equal(c.ok, true); assert.equal(c.prefixo, 'meu/'); assert.equal(c.endpoint, 'https://x.r2.cloudflarestorage.com'); assert.equal(c.manter, 8);
});

test('envio semanal: envia, confere o tamanho, guarda só as últimas cópias e respeita o intervalo', async () => {
  const objetos = new Map(), pedidos = [];
  const srv = http.createServer((req, res) => {
    const partes = []; req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      const corpo = Buffer.concat(partes), u = new URL(req.url, 'http://x'); pedidos.push({ m: req.method, p: u.pathname, h: req.headers, corpo });
      const chave = decodeURIComponent(u.pathname.replace(/^\/bucket\//, ''));
      if (req.method === 'PUT') { objetos.set(chave, corpo); return res.writeHead(200, { ETag: '"x"' }).end(); }
      if (req.method === 'HEAD') return objetos.has(chave) ? res.writeHead(200, { 'content-length': objetos.get(chave).length }).end() : res.writeHead(404).end();
      if (req.method === 'DELETE') { objetos.delete(chave); return res.writeHead(204).end(); }
      if (req.method === 'GET') return res.writeHead(200).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${[...objetos].map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.length}</Size></Contents>`).join('')}</ListBucketResult>`);
      res.writeHead(405).end();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const porta = srv.address().port;
  Object.assign(process.env, { BACKUP_S3_ENDPOINT: `http://127.0.0.1:${porta}`, BACKUP_S3_BUCKET: 'bucket', BACKUP_S3_KEY_ID: 'CHAVE', BACKUP_S3_SECRET: 'segredo', BACKUP_S3_PREFIXO: 'radar/', BACKUP_EXTERNO_MANTER: '3' });
  try {
    // cópias antigas já no armazenamento: devem sobrar só as 2 mais novas + a nova
    for (const d of ['2025-01-01', '2025-01-08', '2025-01-15', '2025-01-22']) objetos.set(`radar/dados-${d}.db.gz`, Buffer.from('antiga'));
    objetos.set('radar/outra-coisa.txt', Buffer.from('não é backup'));
    const r = await ext.semanal({ forcar: true });
    assert.equal(r.erro, undefined, r.erro);
    assert.ok(r.enviado.arquivo.startsWith('dados-') && r.enviado.tamanho > 0);
    const put = pedidos.find((p) => p.m === 'PUT');
    assert.match(put.h.authorization, /^AWS4-HMAC-SHA256 Credential=CHAVE\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=.*content-length.*host.*x-amz-content-sha256.*x-amz-date, Signature=[0-9a-f]{64}$/);
    assert.equal(put.h['x-amz-content-sha256'], crypto.createHash('sha256').update(put.corpo).digest('hex'), 'o hash declarado não confere com o conteúdo enviado');
    assert.equal(put.corpo.subarray(0, 2).toString('hex'), '1f8b', 'deveria enviar o arquivo .gz');
    const nomes = [...objetos.keys()].filter((k) => /dados-/.test(k)).sort();
    assert.equal(nomes.length, 3, `deveriam sobrar 3 cópias: ${nomes}`);
    assert.ok(nomes.includes(`radar/${r.enviado.arquivo}`) && !nomes.includes('radar/dados-2025-01-01.db.gz'));
    assert.ok(objetos.has('radar/outra-coisa.txt'), 'nunca pode apagar arquivo que não seja backup');
    // dentro do intervalo: não envia de novo
    const antes = pedidos.length;
    assert.equal((await ext.semanal()).adiado, true);
    assert.equal(pedidos.length, antes);
    assert.equal(ext.resumo().configurado, true);
  } finally { srv.close(); }
});

test('envio semanal: falha do armazenamento vira erro legível e não derruba nada', async () => {
  Object.assign(process.env, { BACKUP_S3_ENDPOINT: 'http://127.0.0.1:1', BACKUP_S3_BUCKET: 'b', BACKUP_S3_KEY_ID: 'k', BACKUP_S3_SECRET: 's' });
  const el = console.error; console.error = () => {};
  try { const r = await ext.semanal({ forcar: true }); assert.match(r.erro, /armazenamento externo/); assert.match(ext.resumo().erro, /armazenamento externo/); } finally { console.error = el; }
});
