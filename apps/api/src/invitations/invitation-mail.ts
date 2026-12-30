import type { Role } from '@tenantforge/shared';
import type { Mail } from '../mail/mailer.js';

export interface InvitationMailInput {
  to: string;
  tenantName: string;
  role: Role;
  link: string;
  expiresAt: Date;
}

export function invitationMail({ to, tenantName, role, link, expiresAt }: InvitationMailInput): Mail {
  const intro = `You have been invited to join ${tenantName} on TenantForge as ${role.toLowerCase()}.`;
  const expiry = `The link works once, until ${expiresAt.toUTCString()}. If you did not expect this email, ignore it.`;
  return {
    to,
    subject: `Join ${tenantName} on TenantForge`,
    text: `${intro}\n\nAccept the invitation: ${link}\n\n${expiry}\n`,
    html: `<p>${escapeHtml(intro)}</p>
<p><a href="${escapeHtml(link)}">Accept the invitation</a></p>
<p>${escapeHtml(expiry)}</p>`,
  };
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Workspace names are user input. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ENTITIES[character]!);
}
