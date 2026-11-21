import { jsonSecret } from "./core.js";

const EMAIL = /^[^\s@<>",]{1,64}@[^\s@<>",]+\.[^\s@<>",]{2,}$/;
const NAMED = /^\s*"?([^"<>\r\n]{1,80}?)"?\s*<([^<>\s]+)>\s*$/;

export function mailAddress(raw) {
  if (typeof raw !== "string" || raw.length > 200) return null;
  const named = NAMED.exec(raw);
  const email = (named ? named[2] : raw.trim()).toLowerCase();
  if (!EMAIL.test(email)) return null;
  const name = named ? named[1].trim() : "";
  return { name, email, header: name ? `"${name.replace(/"/g, "")}" <${email}>` : email };
}

const testMailer = {
  id: "test",
  needs: [],
  allowed: (env) => env.ARKE_MAIL_TEST === "on",
  async send(env, keys, message) {
    if (keys.refuseMail) throw new Error("test mailer refused the message");
    if (Array.isArray(env.ARKE_TEST_OUTBOX)) env.ARKE_TEST_OUTBOX.push(message);
    return { messageId: `test_mail_${message.idempotencyKey}` };
  },
};

export const MAILERS = { test: testMailer };

export function activeMailer(env) {
  const mailer = MAILERS[env.ARKE_MAIL_PROVIDER];
  if (!mailer || (mailer.allowed && !mailer.allowed(env))) return null;
  const keys = jsonSecret(env, "MAIL_KEYS");
  if (!keys || !mailer.needs.every((k) => typeof keys[k] === "string" && keys[k])) return null;
  const from = mailAddress(keys.from);
  if (!from) return null;
  return { mailer, keys, from, notify: mailAddress(keys.notify), replyTo: mailAddress(keys.replyTo) ?? mailAddress(keys.notify) };
}
