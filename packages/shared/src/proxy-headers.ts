/**
 * How the web app tells the API who is calling through it. The API believes the address only next to
 * the secret, which both know as WEB_PROXY_SECRET. The web app drops both if a browser sends them.
 */
export const CLIENT_IP_HEADER = 'x-tenantforge-client-ip';
export const PROXY_SECRET_HEADER = 'x-tenantforge-proxy-secret';
