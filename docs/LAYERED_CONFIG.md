# Layered Configuration System

Traditional Clash/sing-box panels force you to clone and hand-edit monolithic YAML templates for every scenario (e.g. China outbound, China outbound with pinned AI egress, overseas return-to-China, corporate egress). Changing one DNS server or rule means editing 4 separate files.

Proxy Manager v2 introduces **4 composable configuration layers** plus **template inheritance**, while keeping 100% compatibility with existing `raw` YAML templates.

---

## Composition Pipeline

When a template has `mode: "layered"`, `ConfigLayersService` compiles it deterministically in this exact order:

1. **Parent Template** (`parentTemplateId`, optional): Inherits the compiled YAML of a base template (cycle-protected).
2. **`base` Layers** (sorted by `priority`): Core client settings (`mixed-port`, `sniffer`, `geodata-mode`, `geox-url`, `tcp-concurrent`). Deep-merged.
3. **`dns` Layers** (sorted by `priority`): `dns` block (`default-nameserver`, `nameserver`, `proxy-server-nameserver`, `nameserver-policy`). Deep-merged.
4. **`rules` Layers** (sorted by `priority`):
   - `position: "prepend"` rules are inserted **above** inherited rules (e.g. ads rejection, corporate bypass, private LAN).
   - `position: "append"` rules are appended **below** inherited rules (e.g. geoip fallback).
5. **`patch` Layers**: Appends template-specific `proxies` (such as chained `dialer-proxy` hops), `proxy-groups`, and extra config overrides.
6. **Template Overrides**:
   - `extraRulesPrepend` / `extraRulesAppend`
   - `overrideYaml`
   - **`targetRemaps`** (e.g. `{"AI": "TailscaleEgressSG"}`): Rewrites rule target groups cleanly without duplicating rules!
7. **Rule Normalization**: Deduplicates identical rule lines and guarantees `MATCH,...` always stays at the very bottom.

---

## Starter Layers Included Out of the Box

On first boot, Proxy Manager seeds 7 reusable starter layers (tagged `starter`):

- `base-mihomo-core` (`base`) — sniffer (TLS/QUIC/HTTP), `geodata-mode`, `MetaCubeX/meta-rules-dat` geox URLs
- `dns-china-split` (`dns`) — domestic DoH for `geosite:cn,private`, proxy DoT for foreign domains
- `dns-overseas-return` (`dns`) — direct `1.1.1.1`/`8.8.8.8` default, domestic DoH via `回国` for `geosite:cn`
- `rules-ads-and-private` (`rules`, prepend) — `category-ads-all` reject + `private` direct
- `rules-ai-services` (`rules`, append) — `MetaCubeX` `category-ai-!cn` + `aiplatform.googleapis.com`
- `rules-china-outbound-core` (`rules`, append) — domain-first rules + `GEOIP,CN` + single-port fallbacks
- `rules-overseas-return-core` (`rules`, append) — `geosite:cn` → `回国`, non-CN direct, trailing `GEOIP,CN` → `回国`, `MATCH,DIRECT`

---

## Example: Deriving a Specialized Template Without Duplicating YAML

Suppose you already have a `standard` template and want a variant `standard-ai-sg` that pins AI + corporate domains to a Singapore egress group (`EgressSG`):

1. Create a new template with `mode: "layered"`.
2. Set `parentTemplateId` = `standard`.
3. Set `targetRemaps`:
   ```text
   AI=EgressSG
   ```
4. Set `extraRulesPrepend`:
   ```text
   IP-CIDR,100.64.0.0/24,EgressSG,no-resolve
   DOMAIN-SUFFIX,corp.example.com,EgressSG
   ```
5. Click **Compile & Preview** to inspect both the compiled Clash YAML and sing-box JSON, and use the **Route Simulator** tab to verify `claude.ai` and `corp.example.com` both match `EgressSG`.
