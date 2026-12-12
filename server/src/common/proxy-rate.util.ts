import { load, dump } from 'js-yaml';

function loadRate(str: string | undefined | number | null): number {
  if (!str) return 0;
  if (typeof str === 'number') return str;
  return Number(str.toLowerCase().replace('mbps', '').trim()) || 0;
}

export function changeProxyRate(
  proxy: Record<string, unknown>,
  upload?: string,
  download?: string,
): Record<string, unknown> {
  const plain = JSON.parse(JSON.stringify(proxy));
  const target = plain._doc || plain;
  if (!target.clashRule) return target;

  let link = target.link as string | undefined;
  const clashRule = (load(target.clashRule as string) || {}) as Record<string, unknown>;

  if (upload) {
    const upVal = loadRate(upload);
    if (upVal > 0) {
      if (link) {
        try {
          const url = new URL(link);
          url.searchParams.set('upmbps', `${upVal} mbps`);
          link = url.toString();
        } catch {
          // ignore non-standard URI
        }
      }
      clashRule.up = `${upVal} mbps`;
    }
  }

  if (download) {
    const downVal = loadRate(download);
    if (downVal > 0) {
      if (link) {
        try {
          const url = new URL(link);
          url.searchParams.set('downmbps', `${downVal} mbps`);
          link = url.toString();
        } catch {
          // ignore non-standard URI
        }
      }
      clashRule.down = `${downVal} mbps`;
    }
  }

  target.clashRule = dump(clashRule);
  if (link) target.link = link;
  return target;
}
