import dns from 'node:dns'
import nodemailer from 'nodemailer'
import { upstream } from './errors.ts'
import { escapeHtml } from './escape.ts'
import { settings, smtpConfig } from './settings.ts'

export interface SystemMail {
  to: string
  subject: string
  heading: string
  lines: string[]
  button?: { label: string; url: string }
}

function layout(mail: SystemMail): string {
  const brand = escapeHtml(settings().brand.name)
  const button = mail.button
    ? `<p style="margin:28px 0"><a href="${escapeHtml(mail.button.url)}" style="display:inline-block;background:#000000;color:#ffffff;text-decoration:none;font-weight:600;padding:13px 22px;border-radius:8px">${escapeHtml(mail.button.label)}</a></p><p style="font-size:13px;color:#6b6f76;word-break:break-all">If the button does not work, open this address: ${escapeHtml(mail.button.url)}</p>`
    : ''
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#f2f2f0;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1d1d1f"><table role="presentation" align="center" width="100%" style="max-width:520px;background:#ffffff;border-radius:14px" cellpadding="0" cellspacing="0"><tr><td style="padding:32px"><p style="margin:0 0 24px;font-weight:700">${brand}</p><h1 style="font-size:22px;line-height:1.3;margin:0 0 16px">${escapeHtml(mail.heading)}</h1>${mail.lines.map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 12px">${escapeHtml(l)}</p>`).join('')}${button}</td></tr></table></body></html>`
}

/** Sends the app's own mail (password resets, notices) through the server set up by the administrator. */
export async function sendSystemMail(mail: SystemMail): Promise<void> {
  const smtp = smtpConfig()
  if (!smtp) throw upstream('Outgoing mail for this site has not been set up yet.', 'no_system_mail')
  const transport = nodemailer.createTransport({
    host: (await dns.promises.lookup(smtp.host, { verbatim: false })).address,
    tls: { servername: smtp.host },
    port: smtp.port,
    secure: smtp.security === 'tls',
    requireTLS: smtp.security === 'starttls',
    ignoreTLS: smtp.security === 'none',
    ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.password } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  })
  try {
    await transport.sendMail({
      from: { name: settings().brand.name, address: smtp.from },
      to: mail.to,
      subject: mail.subject,
      text: [mail.heading, '', ...mail.lines, ...(mail.button ? ['', `${mail.button.label}: ${mail.button.url}`] : [])].join('\n'),
      html: layout(mail),
    })
  } finally {
    transport.close()
  }
}
