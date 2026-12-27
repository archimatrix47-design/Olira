// A pretend mail server on this computer, for tests: it speaks just enough SMTP for nodemailer
// (no TLS, any password), keeps every message and sends nothing anywhere.
import net from 'node:net';

const decode = (raw) => raw.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
const header = (raw, name) => {
  const head = raw.split(/\r\n\r\n/)[0].replace(/\r\n[ \t]+/g, ' ');
  const m = head.match(new RegExp(`^${name}: (.*)$`, 'mi'));
  return m ? m[1].replace(/=\?UTF-8\?Q\?(.*?)\?=/gi, (_x, t) => decode(t.replace(/_/g, ' '))).replace(/=\?UTF-8\?B\?(.*?)\?=/gi, (_x, t) => Buffer.from(t, 'base64').toString('utf8')) : '';
};

/** Start it (before: waited for ahead of each "kept", for a slow server): { port, mails: [{ from, to: [all recipients, bcc included], subject, body }], clear(), close() }. */
export async function fakeSmtp({ before = async () => {} } = {}) {
  const mails = [];
  const server = net.createServer((socket) => {
    let buf = '', data = null, from = '', to = [], auth = 0;
    const say = (line) => socket.write(`${line}\r\n`);
    say('220 pretend.example ESMTP');
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        if (data !== null) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          const raw = data + buf.slice(0, end);
          buf = buf.slice(end + 5);
          data = null;
          mails.push({ from, to, subject: header(raw, 'Subject'), replyTo: header(raw, 'Reply-To'), body: decode(raw) });
          from = ''; to = [];
          before().then(() => say('250 2.0.0 kept'));
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        if (auth) { auth -= 1; say(auth ? '334 UGFzc3dvcmQ6' : '235 2.7.0 ok'); continue; }
        const verb = line.split(' ')[0].toUpperCase();
        if (verb === 'EHLO') { say('250-pretend.example'); say('250-AUTH PLAIN LOGIN'); say('250 8BITMIME'); }
        else if (verb === 'HELO') say('250 pretend.example');
        else if (verb === 'AUTH') {
          const [, kind, arg] = line.split(' ');
          if (/^PLAIN$/i.test(kind) && arg) say('235 2.7.0 ok');
          else if (/^PLAIN$/i.test(kind)) { auth = 1; say('334 '); }
          else { auth = 2; say('334 VXNlcm5hbWU6'); }
        } else if (verb === 'MAIL') { from = (line.match(/<([^>]*)>/) || [])[1] || ''; say('250 ok'); }
        else if (verb === 'RCPT') { to.push((line.match(/<([^>]*)>/) || [])[1] || ''); say('250 ok'); }
        else if (verb === 'DATA') { data = ''; say('354 go on'); }
        else if (verb === 'QUIT') { say('221 bye'); socket.end(); return; }
        else say('250 ok');
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, mails, clear: () => { mails.length = 0; }, close: () => new Promise((r) => server.close(r)) };
}
