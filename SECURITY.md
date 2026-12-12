# Security Policy

## Reporting a Vulnerability

Please do **not** open public GitHub issues for security vulnerabilities (such as auth bypass, secret disclosure, or command injection in host setup scripts). Instead, report privately via GitHub Security Advisories or direct maintainer contact.

## Operational Security Best Practices

1. **Always set strong `ADMIN_PASSWORD`, `JWT_SECRET`, and `ENCRYPTION_KEY`** in production (never use defaults).
2. **Never expose Clash / sing-box `external_controller` (port 9090) publicly** — restrict it to loopback, VPN, or Tailscale/WireGuard interfaces with a strong Bearer secret.
3. **Treat subscription `pathname` values as bearer credentials** — anyone with the URL can fetch the node list. Use the built-in `rotate link` action if a link leaks.
4. **Isolate internal networks on public proxy nodes**: enable `blockPrivateIp` when provisioning public-facing nodes so shared users cannot reach private/mesh IPs through your egress server.
