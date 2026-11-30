import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function attachmentPath(name) {
  const match = /^(media|receipts)\/([^/\\]+)$/.exec(name);
  assert(match && !['.', '..'].includes(match[2]) && !/[<>:"|?*\x00-\x1f]/.test(match[2]));
  return [match[1], match[2]];
}

async function restore() {
  assert(process.argv.length === 3);
  const root = fs.realpathSync(process.argv[2]);
  assert(fs.statSync(root).isDirectory());
  const destination = path.join(root, 'data');
  if (fs.existsSync(destination)) {
    console.error('Ya existe la carpeta data en ese volumen. Usa una carpeta nueva para la restauración.');
    process.exitCode = 1;
    return;
  }
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const { manifest, chats, orderStore, attachments } = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''));
  assert.equal(manifest.format, 'render-aula-prime-partial-v1');
  const conversations = Object.entries(chats);
  assert.equal(conversations.length, manifest.chats);
  let messages = 0;
  for (const [id, chat] of conversations) {
    assert.equal(id, chat.jid);
    assert(Array.isArray(chat.messages));
    messages += chat.messages.length;
  }
  assert.equal(messages, manifest.messages);
  assert.equal(orderStore.orders.length, manifest.orders);
  const paid = orderStore.orders.filter(({ paymentStatus }) => paymentStatus === 'CONFIRMADO');
  assert.equal(paid.length, manifest.paidOrders);
  assert.equal(orderStore.receipts.length, manifest.receipts);
  assert.equal(orderStore.movements.length, manifest.movements);

  const stage = fs.mkdtempSync(path.join(root, '.restauracion-'));
  try {
    fs.writeFileSync(path.join(stage, 'chats.json'), JSON.stringify(chats), { mode: 0o600, flag: 'wx' });
    fs.writeFileSync(path.join(stage, 'orders.json'), JSON.stringify(orderStore), { mode: 0o600, flag: 'wx' });
    for (const [name, data] of Object.entries(attachments)) {
      const [folder, file] = attachmentPath(name);
      const bytes = Buffer.from(data.base64, 'base64');
      assert.equal(bytes.length, data.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), data.sha256);
      const directory = path.join(stage, folder);
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(directory, file), bytes, { mode: 0o600, flag: 'wx' });
    }
    if (fs.existsSync(destination)) throw new Error('El destino dejó de estar vacío.');
    fs.renameSync(stage, destination);
  } finally {
    if (fs.existsSync(stage)) {
      const resolved = fs.realpathSync(stage);
      assert.equal(path.dirname(resolved), root);
      assert(path.basename(resolved).startsWith('.restauracion-'));
      fs.rmSync(resolved, { force: true, recursive: true });
    }
  }
  console.log(JSON.stringify({
    chats: conversations.length, messages, orders: orderStore.orders.length,
    paid: paid.length, attachments: Object.keys(attachments).length, whatsappSessionRestored: false
  }));
}

try {
  await restore();
} catch {
  console.error('No se pudo restaurar la copia. Comprueba el formato, la integridad y el directorio de destino.');
  process.exitCode = 1;
}
