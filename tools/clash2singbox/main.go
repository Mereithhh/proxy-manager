package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"strconv"
	"strings"

	"github.com/xmdhs/clash2singbox/convert"
	clashmodel "github.com/xmdhs/clash2singbox/model/clash"
	"gopkg.in/yaml.v3"
)

// ClashConfig represents the Clash YAML configuration (superset of clash.Clash)
type ClashConfig struct {
	Proxies        []clashmodel.Proxies    `yaml:"proxies"`
	ProxyGroups    []ProxyGroup            `yaml:"proxy-groups"`
	ProxyProviders map[string]Provider     `yaml:"proxy-providers"`
	Rules          []string                `yaml:"rules"`
	RuleProviders  map[string]RuleProvider `yaml:"rule-providers"`
	DNS            ClashDNS                `yaml:"dns"`
}

// ClashDNS is the subset of the clash/mihomo dns section we translate.
// nameserver-policy values may be a string or a list in YAML, hence interface{}.
type ClashDNS struct {
	IPv6                  *bool                  `yaml:"ipv6"`
	DefaultNameserver     []string               `yaml:"default-nameserver"`
	Nameserver            []string               `yaml:"nameserver"`
	ProxyServerNameserver []string               `yaml:"proxy-server-nameserver"`
	NameserverPolicy      map[string]interface{} `yaml:"nameserver-policy"`
}

type ProxyGroup struct {
	Name      string   `yaml:"name"`
	Type      string   `yaml:"type"`
	Proxies   []string `yaml:"proxies"`
	URL       string   `yaml:"url"`
	Interval  int      `yaml:"interval"`
	Tolerance int      `yaml:"tolerance"`
	Use       []string `yaml:"use"`
	Filter    string   `yaml:"filter"`
	Strategy  string   `yaml:"strategy"`
}

type Provider struct {
	Type        string      `yaml:"type"`
	URL         string      `yaml:"url"`
	Interval    int         `yaml:"interval"`
	Path        string      `yaml:"path"`
	HealthCheck HealthCheck `yaml:"health-check"`
	Filter      string      `yaml:"filter"`
}

type HealthCheck struct {
	Enable   bool   `yaml:"enable"`
	URL      string `yaml:"url"`
	Interval int    `yaml:"interval"`
}

type RuleProvider struct {
	Type     string `yaml:"type"`
	Behavior string `yaml:"behavior"`
	URL      string `yaml:"url"`
	Path     string `yaml:"path"`
	Interval int    `yaml:"interval"`
}

// SingBoxConfig represents the sing-box JSON configuration
type SingBoxConfig struct {
	Log          SingBoxLog          `json:"log"`
	DNS          SingBoxDNS          `json:"dns"`
	Inbounds     []SingBoxInbound    `json:"inbounds"`
	Outbounds    []interface{}       `json:"outbounds"`
	Route        SingBoxRoute        `json:"route"`
	Experimental SingBoxExperimental `json:"experimental"`
}

type SingBoxLog struct {
	Level     string `json:"level"`
	Timestamp bool   `json:"timestamp"`
}

// sing-box >=1.12 DNS server format (legacy "address" servers were removed in 1.14).
type SingBoxDNS struct {
	Servers  []SingBoxDNSServer `json:"servers"`
	Rules    []SingBoxDNSRule   `json:"rules"`
	Final    string             `json:"final,omitempty"`
	Strategy string             `json:"strategy,omitempty"`
}

type SingBoxDNSServer struct {
	Type           string `json:"type"`
	Tag            string `json:"tag"`
	Server         string `json:"server,omitempty"`
	ServerPort     int    `json:"server_port,omitempty"`
	Path           string `json:"path,omitempty"`
	DomainResolver string `json:"domain_resolver,omitempty"`
	Detour         string `json:"detour,omitempty"`
}

type SingBoxDNSRule struct {
	Server        string   `json:"server,omitempty"`
	ClashMode     string   `json:"clash_mode,omitempty"`
	Domain        []string `json:"domain,omitempty"`
	DomainSuffix  []string `json:"domain_suffix,omitempty"`
	DomainKeyword []string `json:"domain_keyword,omitempty"`
	RuleSet       []string `json:"rule_set,omitempty"`
}

type SingBoxInbound struct {
	Type           string   `json:"type"`
	Tag            string   `json:"tag"`
	Listen         string   `json:"listen,omitempty"`
	ListenPort     int      `json:"listen_port,omitempty"`
	Address        []string `json:"address,omitempty"`
	AutoRoute      bool     `json:"auto_route,omitempty"`
	StrictRoute    bool     `json:"strict_route,omitempty"`
	Stack          string   `json:"stack,omitempty"`
	SetSystemProxy bool     `json:"set_system_proxy,omitempty"`
}

type SingBoxRoute struct {
	Rules                 []SingBoxRouteRule `json:"rules"`
	RuleSet               []SingBoxRuleSet   `json:"rule_set,omitempty"`
	Final                 string             `json:"final"`
	AutoDetectInterface   bool               `json:"auto_detect_interface"`
	DefaultDomainResolver string             `json:"default_domain_resolver,omitempty"`
}

type SingBoxRouteRule struct {
	Protocol      []string `json:"protocol,omitempty"`
	Domain        []string `json:"domain,omitempty"`
	DomainSuffix  []string `json:"domain_suffix,omitempty"`
	DomainKeyword []string `json:"domain_keyword,omitempty"`
	IPCidr        []string `json:"ip_cidr,omitempty"`
	SourceIPCidr  []string `json:"source_ip_cidr,omitempty"`
	GeoIP         []string `json:"geoip,omitempty"`
	ProcessName   []string `json:"process_name,omitempty"`
	RuleSet       []string `json:"rule_set,omitempty"`
	Port          []int    `json:"port,omitempty"`
	SourcePort    []int    `json:"source_port,omitempty"`
	ClashMode     string   `json:"clash_mode,omitempty"`
	Outbound      string   `json:"outbound,omitempty"`
	Action        string   `json:"action,omitempty"`
}

type SingBoxRuleSet struct {
	Tag            string `json:"tag"`
	Type           string `json:"type"`
	Format         string `json:"format"`
	URL            string `json:"url"`
	DownloadDetour string `json:"download_detour,omitempty"`
}

type SingBoxExperimental struct {
	ClashAPI  *SingBoxClashAPI  `json:"clash_api,omitempty"`
	CacheFile *SingBoxCacheFile `json:"cache_file,omitempty"`
}

// cache_file persists downloaded rule-sets (and selector choices), so a client
// whose rule-set download fails on a later start can still come up.
type SingBoxCacheFile struct {
	Enabled bool `json:"enabled"`
}

type SingBoxClashAPI struct {
	ExternalController string `json:"external_controller"`
}

func main() {
	file := flag.String("f", "", "clash yaml config file path")
	flag.Parse()

	if *file == "" {
		log.Fatal("Usage: clash2singbox -f <clash-config.yaml>")
	}

	data, err := os.ReadFile(*file)
	if err != nil {
		log.Fatalf("Failed to read file: %v", err)
	}

	var clashCfg ClashConfig
	if err := yaml.Unmarshal(data, &clashCfg); err != nil {
		log.Fatalf("Failed to parse YAML: %v", err)
	}

	singboxCfg := convertConfig(clashCfg)

	output, err := json.MarshalIndent(singboxCfg, "", "  ")
	if err != nil {
		log.Fatalf("Failed to marshal JSON: %v", err)
	}

	fmt.Println(string(output))
}

func convertConfig(clash ClashConfig) SingBoxConfig {
	cfg := SingBoxConfig{
		Log: SingBoxLog{
			Level:     "info",
			Timestamp: true,
		},
		Inbounds: []SingBoxInbound{
			{
				Type:      "tun",
				Tag:       "tun-in",
				Address:   []string{"172.19.0.1/30", "fdfe:dcba:9876::1/126"},
				AutoRoute: true,
				Stack:     "mixed",
			},
		},
		Experimental: SingBoxExperimental{
			ClashAPI: &SingBoxClashAPI{
				ExternalController: "127.0.0.1:9090",
			},
			CacheFile: &SingBoxCacheFile{Enabled: true},
		},
	}

	// Convert proxies using xmdhs/clash2singbox library
	proxyOutbounds := convertProxies(clash)

	// Convert proxy-groups
	groupOutbounds := convertGroups(clash.ProxyGroups, clash.ProxyProviders)

	// Groups first, then proxies
	var outbounds []interface{}
	outbounds = append(outbounds, groupOutbounds...)
	outbounds = append(outbounds, proxyOutbounds...)

	// Add built-in outbounds
	// sing-box >=1.11: block/dns outbounds are replaced by route rule actions
	outbounds = append(outbounds,
		map[string]interface{}{"type": "direct", "tag": "DIRECT"},
	)

	cfg.Outbounds = outbounds

	// Outbound tags that a DNS server may legally detour through
	knownOutbounds := map[string]bool{"DIRECT": true}
	for _, g := range clash.ProxyGroups {
		knownOutbounds[g.Name] = true
	}
	for _, p := range clash.Proxies {
		knownOutbounds[p.Name] = true
	}

	// Convert rules
	route, final := convertRules(clash.Rules, clash.RuleProviders)
	route.AutoDetectInterface = true

	// DNS is derived from the clash dns section so that e.g. a "回国" template
	// (cn domains resolved through the CN outbound) keeps its semantics.
	dns, dnsRuleSets := buildDNS(clash.DNS, knownOutbounds)
	if clash.DNS.IPv6 != nil && !*clash.DNS.IPv6 {
		// clash "dns.ipv6: false" drops AAAA answers; without this a dual-stack
		// phone connects to v6 addresses that the CN exit cannot reach.
		dns.Strategy = "ipv4_only"
	}
	cfg.DNS = dns
	route.DefaultDomainResolver = "local-dns"
	have := make(map[string]bool, len(route.RuleSet))
	for _, rs := range route.RuleSet {
		have[rs.Tag] = true
	}
	for tag, url := range dnsRuleSets {
		if have[tag] {
			continue
		}
		route.RuleSet = append(route.RuleSet, SingBoxRuleSet{
			Tag: tag, Type: "remote", Format: "binary", URL: url, DownloadDetour: "DIRECT",
		})
	}
	pruneDNSRules(&cfg.DNS, route.RuleSet)
	if final != "" {
		route.Final = final
	} else {
		route.Final = "PROXY"
	}
	// Prepend sniff + DNS hijack rule actions (sing-box >=1.11)
	head := []SingBoxRouteRule{
		{Action: "sniff"},
		{Protocol: []string{"dns"}, Action: "hijack-dns"},
	}
	route.Rules = append(head, route.Rules...)
	cfg.Route = route

	return cfg
}

// parseClashDNSServer turns a clash nameserver entry ("tls://1.1.1.1#GROUP",
// "https://doh.pub/dns-query", "223.5.5.5") into a sing-box >=1.12 server.
// The "#tag" suffix is clash's "send this query through that proxy" marker.
func parseClashDNSServer(entry string, knownOutbounds map[string]bool) (SingBoxDNSServer, bool) {
	entry = strings.TrimSpace(entry)
	if entry == "" {
		return SingBoxDNSServer{}, false
	}
	detour := ""
	if i := strings.Index(entry, "#"); i >= 0 {
		detour = strings.TrimSpace(entry[i+1:])
		entry = entry[:i]
	}
	if detour != "" && !knownOutbounds[detour] {
		// The whole point of that entry was to query through that outbound
		// (typically an internal resolver); without it the server is useless.
		log.Printf("Warning: dropping dns server %s: unknown outbound %q", entry, detour)
		return SingBoxDNSServer{}, false
	}
	if detour == "DIRECT" {
		// direct is the default; keep the config minimal
		detour = ""
	}

	srv := SingBoxDNSServer{Detour: detour}
	switch {
	case entry == "system" || entry == "local" || strings.HasPrefix(entry, "dhcp://"):
		srv.Type = "local"
		srv.Detour = ""
		return srv, true
	case strings.HasPrefix(entry, "https://"), strings.HasPrefix(entry, "h3://"):
		srv.Type = "https"
		if strings.HasPrefix(entry, "h3://") {
			srv.Type = "h3"
		}
		rest := entry[strings.Index(entry, "://")+3:]
		host, path := rest, ""
		if i := strings.Index(rest, "/"); i >= 0 {
			host, path = rest[:i], rest[i:]
		}
		srv.Server, srv.ServerPort = splitHostPort(host)
		if path != "" && path != "/dns-query" {
			srv.Path = path
		}
	case strings.HasPrefix(entry, "tls://"), strings.HasPrefix(entry, "quic://"), strings.HasPrefix(entry, "tcp://"), strings.HasPrefix(entry, "udp://"):
		scheme := entry[:strings.Index(entry, "://")]
		srv.Type = scheme
		srv.Server, srv.ServerPort = splitHostPort(entry[len(scheme)+3:])
	default:
		if strings.ContainsAny(entry, "/") {
			return SingBoxDNSServer{}, false
		}
		srv.Type = "udp"
		srv.Server, srv.ServerPort = splitHostPort(entry)
	}
	if srv.Server == "" {
		return SingBoxDNSServer{}, false
	}
	// Servers addressed by domain name need a resolver of their own.
	if strings.Trim(srv.Server, "0123456789.:abcdefABCDEF[]") != "" {
		srv.DomainResolver = "local-dns"
	}
	return srv, true
}

func splitHostPort(s string) (string, int) {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "[") {
		if i := strings.Index(s, "]"); i >= 0 {
			host := s[1:i]
			if rest := s[i+1:]; strings.HasPrefix(rest, ":") {
				if n, err := strconv.Atoi(rest[1:]); err == nil {
					return host, n
				}
			}
			return host, 0
		}
	}
	if strings.Count(s, ":") == 1 {
		host, port, _ := strings.Cut(s, ":")
		if n, err := strconv.Atoi(port); err == nil {
			return host, n
		}
	}
	return s, 0
}

func policyServers(v interface{}) []string {
	switch t := v.(type) {
	case string:
		return []string{t}
	case []interface{}:
		var out []string
		for _, x := range t {
			if s, ok := x.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	return nil
}

// buildDNS translates the clash dns section into sing-box >=1.12 DNS config.
// Returns the DNS block plus any geosite rule-sets the DNS rules depend on
// (tag -> url) so the caller can register them under route.rule_set.
func buildDNS(clash ClashDNS, knownOutbounds map[string]bool) (SingBoxDNS, map[string]string) {
	ruleSets := make(map[string]string)
	var dns SingBoxDNS

	// Bootstrap resolver for DoH/DoT servers given by hostname and for outbound
	// server names (route.default_domain_resolver): plain UDP, always direct.
	local := SingBoxDNSServer{Type: "udp", Tag: "local-dns", Server: "223.5.5.5"}
	for _, ns := range clash.DefaultNameserver {
		if s, ok := parseClashDNSServer(ns, knownOutbounds); ok && s.Type == "udp" && s.DomainResolver == "" {
			local.Server, local.ServerPort = s.Server, s.ServerPort
			break
		}
	}
	dns.Servers = append(dns.Servers, local)

	seen := map[string]string{} // dedupe key -> tag
	addServer := func(s SingBoxDNSServer, prefix string) string {
		key := s.Type + "|" + s.Server + "|" + strconv.Itoa(s.ServerPort) + "|" + s.Path + "|" + s.Detour
		if tag, ok := seen[key]; ok {
			return tag
		}
		tag := prefix
		for n := 2; seen["tag|"+tag] != ""; n++ {
			tag = fmt.Sprintf("%s-%d", prefix, n)
		}
		seen[key] = tag
		seen["tag|"+tag] = tag
		s.Tag = tag
		dns.Servers = append(dns.Servers, s)
		return tag
	}

	for _, ns := range clash.Nameserver {
		if s, ok := parseClashDNSServer(ns, knownOutbounds); ok {
			dns.Final = addServer(s, "default-dns")
			break
		}
	}
	if dns.Final == "" {
		// No usable clash dns section: previous hard-coded behaviour.
		dns.Final = addServer(SingBoxDNSServer{Type: "https", Server: "dns.google", DomainResolver: "local-dns", Detour: detourIfKnown("PROXY", knownOutbounds)}, "proxy-dns")
		cn := addServer(SingBoxDNSServer{Type: "https", Server: "dns.alidns.com", DomainResolver: "local-dns"}, "direct-dns")
		dns.Rules = append(dns.Rules, SingBoxDNSRule{DomainSuffix: []string{".cn"}, Server: cn})
		return dns, ruleSets
	}

	// nameserver-policy: keys are "geosite:a,b", "rule-set:x", "+.suffix", "domain"
	keys := make([]string, 0, len(clash.NameserverPolicy))
	for k := range clash.NameserverPolicy {
		keys = append(keys, k)
	}
	sortStrings(keys)
	for _, k := range keys {
		var srvTag string
		for _, entry := range policyServers(clash.NameserverPolicy[k]) {
			if s, ok := parseClashDNSServer(entry, knownOutbounds); ok {
				srvTag = addServer(s, "policy-dns")
				break
			}
		}
		if srvTag == "" {
			continue
		}
		rule := SingBoxDNSRule{Server: srvTag}
		// "geosite:cn,private" means geosite:cn AND geosite:private — the
		// prefix carries over to the following comma-separated items.
		kind := ""
		for _, m := range strings.Split(k, ",") {
			m = strings.TrimSpace(m)
			switch {
			case strings.HasPrefix(m, "geosite:"), strings.HasPrefix(m, "rule-set:"):
				kind, m, _ = strings.Cut(m, ":")
			case strings.Contains(m, ":"):
				kind = "" // unknown matcher such as geoip:
				continue
			case kind != "" && !strings.ContainsAny(m, ".+*"):
				// continuation of the previous geosite:/rule-set: list
			default:
				kind = ""
			}
			switch {
			case kind == "geosite":
				name := strings.ToLower(m)
				tag := "geosite-" + name
				ruleSets[tag] = metaRulesURL("geo/geosite/" + name + ".srs")
				rule.RuleSet = append(rule.RuleSet, tag)
			case kind == "rule-set":
				// clash rule-provider name; mapped to the same tag by convertRules if it exists
				rule.RuleSet = append(rule.RuleSet, m)
			case strings.HasPrefix(m, "+."):
				rule.DomainSuffix = append(rule.DomainSuffix, strings.TrimPrefix(m, "+."))
			case strings.HasPrefix(m, "*."):
				rule.DomainSuffix = append(rule.DomainSuffix, strings.TrimPrefix(m, "*."))
			case strings.HasPrefix(m, "."):
				rule.DomainSuffix = append(rule.DomainSuffix, strings.TrimPrefix(m, "."))
			case m != "":
				rule.Domain = append(rule.Domain, m)
			}
		}
		if rule.RuleSet == nil && rule.DomainSuffix == nil && rule.Domain == nil {
			continue
		}
		dns.Rules = append(dns.Rules, rule)
	}
	return dns, ruleSets
}

func detourIfKnown(tag string, known map[string]bool) string {
	if known[tag] {
		return tag
	}
	return ""
}

func sortStrings(a []string) {
	for i := 1; i < len(a); i++ {
		for j := i; j > 0 && a[j] < a[j-1]; j-- {
			a[j], a[j-1] = a[j-1], a[j]
		}
	}
}

func convertProxies(cfg ClashConfig) []interface{} {
	// Build clash.Clash struct for the library
	clashGroups := make([]clashmodel.ProxyGroup, len(cfg.ProxyGroups))
	for i, g := range cfg.ProxyGroups {
		clashGroups[i] = clashmodel.ProxyGroup{
			Name:    g.Name,
			Type:    g.Type,
			Proxies: g.Proxies,
		}
	}

	clashObj := clashmodel.Clash{
		Proxies:    cfg.Proxies,
		ProxyGroup: clashGroups,
	}

	singboxOuts, err := convert.Clash2sing(clashObj)
	if err != nil {
		log.Printf("Warning: some proxies failed to convert: %v", err)
	}

	// The library only maps dialer-proxy for wireguard; carry it over as detour for every type
	dialerProxy := make(map[string]string)
	for _, p := range cfg.Proxies {
		if p.DialerProxy != "" {
			dialerProxy[p.Name] = p.DialerProxy
		}
	}

	var result []interface{}
	for _, ob := range singboxOuts {
		if d, ok := dialerProxy[ob.Tag]; ok && ob.Detour == "" {
			ob.Detour = d
		}
		result = append(result, ob)
	}
	return result
}

func convertGroups(groups []ProxyGroup, providers map[string]Provider) []interface{} {
	var result []interface{}

	for _, group := range groups {
		ob := map[string]interface{}{
			"tag": group.Name,
		}

		// Build outbounds list
		var outbounds []string
		outbounds = append(outbounds, group.Proxies...)
		// Add provider-based proxy names as outbound references
		for _, useName := range group.Use {
			outbounds = append(outbounds, "{"+useName+"}")
		}

		switch group.Type {
		case "select":
			ob["type"] = "selector"
			ob["outbounds"] = outbounds
		case "url-test":
			ob["type"] = "urltest"
			ob["outbounds"] = outbounds
			if group.URL != "" {
				ob["url"] = group.URL
			} else {
				ob["url"] = "https://www.gstatic.com/generate_204"
			}
			if group.Interval > 0 {
				ob["interval"] = fmt.Sprintf("%ds", group.Interval)
			}
			if group.Tolerance > 0 {
				ob["tolerance"] = group.Tolerance
			}
		case "fallback":
			ob["type"] = "urltest"
			ob["outbounds"] = outbounds
			if group.URL != "" {
				ob["url"] = group.URL
			} else {
				ob["url"] = "https://www.gstatic.com/generate_204"
			}
			if group.Interval > 0 {
				ob["interval"] = fmt.Sprintf("%ds", group.Interval)
			}
		case "load-balance":
			ob["type"] = "urltest"
			ob["outbounds"] = outbounds
			if group.URL != "" {
				ob["url"] = group.URL
			} else {
				ob["url"] = "https://www.gstatic.com/generate_204"
			}
			if group.Interval > 0 {
				ob["interval"] = fmt.Sprintf("%ds", group.Interval)
			}
		case "relay":
			// relay is not directly supported in sing-box, use selector as fallback
			ob["type"] = "selector"
			ob["outbounds"] = outbounds
		default:
			ob["type"] = "selector"
			ob["outbounds"] = outbounds
		}

		result = append(result, ob)
	}

	return result
}

func convertRules(rules []string, ruleProviders map[string]RuleProvider) (SingBoxRoute, string) {
	var route SingBoxRoute
	final := ""

	// Merge only contiguous rules with the same (ruleType, outbound) so rule
	// precedence is strictly preserved across intervening rules.
	type ruleKey struct {
		ruleType string
		outbound string
	}
	var pending []*SingBoxRouteRule
	var lastKey ruleKey
	hasLast := false
	// geosite/geoip rules are expressed as remote .srs rule-sets in sing-box >=1.12
	derivedRuleSets := make(map[string]string)

	parsePorts := func(val string) []int {
		var ports []int
		for _, p := range strings.Split(val, "/") {
			p = strings.TrimSpace(p)
			if n, err := strconv.Atoi(p); err == nil && n > 0 && n <= 65535 {
				ports = append(ports, n)
			}
		}
		return ports
	}

	for _, rule := range rules {
		parts := strings.Split(rule, ",")
		if len(parts) < 2 {
			continue
		}

		ruleType := strings.TrimSpace(parts[0])
		var value, outbound string

		if ruleType == "MATCH" {
			if len(parts) >= 2 {
				final = strings.TrimSpace(parts[1])
			}
			continue
		}

		if len(parts) >= 3 {
			value = strings.TrimSpace(parts[1])
			outbound = strings.TrimSpace(parts[len(parts)-1])
			// Handle no-resolve suffix
			if outbound == "no-resolve" {
				if len(parts) >= 4 {
					outbound = strings.TrimSpace(parts[len(parts)-2])
				} else {
					// Malformed rule with no-resolve but no proper outbound
					continue
				}
			}
		} else {
			continue
		}

		key := ruleKey{ruleType: ruleType, outbound: outbound}
		var existing *SingBoxRouteRule
		if hasLast && lastKey == key {
			existing = pending[len(pending)-1]
		} else {
			existing = &SingBoxRouteRule{Outbound: outbound}
			pending = append(pending, existing)
			lastKey = key
			hasLast = true
		}

		switch ruleType {
		case "DOMAIN":
			existing.Domain = append(existing.Domain, value)
		case "DOMAIN-SUFFIX":
			existing.DomainSuffix = append(existing.DomainSuffix, value)
		case "DOMAIN-KEYWORD":
			existing.DomainKeyword = append(existing.DomainKeyword, value)
		case "IP-CIDR", "IP-CIDR6":
			existing.IPCidr = append(existing.IPCidr, value)
		case "GEOIP":
			tag := "geoip-" + strings.ToLower(value)
			derivedRuleSets[tag] = metaRulesURL("geo/geoip/" + strings.ToLower(value) + ".srs")
			existing.RuleSet = append(existing.RuleSet, tag)
		case "GEOSITE":
			tag := "geosite-" + strings.ToLower(value)
			derivedRuleSets[tag] = metaRulesURL("geo/geosite/" + strings.ToLower(value) + ".srs")
			existing.RuleSet = append(existing.RuleSet, tag)
		case "SRC-PORT":
			existing.SourcePort = append(existing.SourcePort, parsePorts(value)...)
		case "DST-PORT":
			existing.Port = append(existing.Port, parsePorts(value)...)
		case "SRC-IP-CIDR":
			existing.SourceIPCidr = append(existing.SourceIPCidr, value)
		case "PROCESS-NAME":
			existing.ProcessName = append(existing.ProcessName, value)
		case "RULE-SET":
			existing.RuleSet = append(existing.RuleSet, value)
		default:
			log.Printf("Warning: unsupported rule type %s", ruleType)
		}
	}

	// Build route rules in strict source order
	for _, rule := range pending {
		if rule.Domain == nil && rule.DomainSuffix == nil && rule.DomainKeyword == nil &&
			rule.IPCidr == nil && rule.SourceIPCidr == nil && rule.ProcessName == nil &&
			rule.RuleSet == nil && rule.Port == nil && rule.SourcePort == nil {
			continue
		}
		if rule.Outbound == "REJECT" {
			rule.Outbound = ""
			rule.Action = "reject"
		}
		route.Rules = append(route.Rules, *rule)
	}

	// Convert rule-providers to rule_set in deterministic tag order
	rpNames := make([]string, 0, len(ruleProviders))
	for name := range ruleProviders {
		rpNames = append(rpNames, name)
	}
	sortStrings(rpNames)
	for _, name := range rpNames {
		provider := ruleProviders[name]
		ruleSet := SingBoxRuleSet{
			Tag:            name,
			Type:           "remote",
			Format:         "binary",
			DownloadDetour: "DIRECT",
		}

		url := mapRuleProviderURL(provider.URL)
		if url != "" {
			ruleSet.URL = url
		} else {
			log.Printf("Warning: cannot map rule-provider URL for %s: %s, skipping", name, provider.URL)
			continue
		}

		route.RuleSet = append(route.RuleSet, ruleSet)
	}

	derivedTags := make([]string, 0, len(derivedRuleSets))
	for tag := range derivedRuleSets {
		derivedTags = append(derivedTags, tag)
	}
	sortStrings(derivedTags)
	for _, tag := range derivedTags {
		route.RuleSet = append(route.RuleSet, SingBoxRuleSet{
			Tag:            tag,
			Type:           "remote",
			Format:         "binary",
			URL:            derivedRuleSets[tag],
			DownloadDetour: "DIRECT",
		})
	}

	// sing-box rejects the whole config if a rule points at a rule-set that was
	// not emitted (e.g. a clash rule-provider whose URL has no .srs equivalent),
	// so drop dangling references and any rule left without a condition.
	available := make(map[string]bool, len(route.RuleSet))
	for _, rs := range route.RuleSet {
		available[rs.Tag] = true
	}
	kept := route.Rules[:0]
	for _, rule := range route.Rules {
		if rule.RuleSet != nil {
			var live []string
			for _, tag := range rule.RuleSet {
				if available[tag] {
					live = append(live, tag)
				} else {
					log.Printf("Warning: dropping reference to unavailable rule-set %s", tag)
				}
			}
			rule.RuleSet = live
			if live == nil && rule.Domain == nil && rule.DomainSuffix == nil &&
				rule.DomainKeyword == nil && rule.IPCidr == nil && rule.SourceIPCidr == nil &&
				rule.ProcessName == nil && rule.Port == nil && rule.SourcePort == nil {
				continue
			}
		}
		kept = append(kept, rule)
	}
	route.Rules = kept

	return route, final
}

// pruneDNSRules drops dns rules that reference rule-sets absent from route.rule_set
// (sing-box refuses the whole config otherwise).
func pruneDNSRules(dns *SingBoxDNS, ruleSets []SingBoxRuleSet) {
	available := make(map[string]bool, len(ruleSets))
	for _, rs := range ruleSets {
		available[rs.Tag] = true
	}
	kept := dns.Rules[:0]
	for _, r := range dns.Rules {
		var live []string
		for _, tag := range r.RuleSet {
			if available[tag] {
				live = append(live, tag)
			} else {
				log.Printf("Warning: dropping dns rule reference to unavailable rule-set %s", tag)
			}
		}
		r.RuleSet = live
		if r.RuleSet == nil && r.Domain == nil && r.DomainSuffix == nil && r.DomainKeyword == nil {
			continue
		}
		kept = append(kept, r)
	}
	dns.Rules = kept
}

const metaRulesBase = "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/sing/"

// metaRulesURL prefixes metaRulesBase with RULE_SET_MIRROR (if set) for clients
// in regions where direct raw.githubusercontent.com downloads fail on first boot.
func metaRulesURL(rel string) string {
	mirror := strings.TrimRight(strings.TrimSpace(os.Getenv("RULE_SET_MIRROR")), "/")
	if mirror != "" {
		return mirror + "/" + metaRulesBase + rel
	}
	return metaRulesBase + rel
}

func mapRuleProviderURL(url string) string {
	// Templates fetch rule lists through a GitHub mirror; the .srs twin is
	// looked up by the upstream URL.
	if i := strings.Index(url, "/https://"); i > 0 {
		url = url[i+1:]
	}
	loyalsoldierPrefix := "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/"

	if strings.HasPrefix(url, loyalsoldierPrefix) {
		filename := strings.TrimPrefix(url, loyalsoldierPrefix)
		filename = strings.TrimSuffix(filename, ".txt")
		knownMappings := map[string]string{
			"reject":       "geo/geosite/category-ads-all.srs",
			"icloud":       "geo/geosite/icloud.srs",
			"apple":        "geo/geosite/apple.srs",
			"google":       "geo/geosite/google.srs",
			"proxy":        "geo/geosite/geolocation-!cn.srs",
			"direct":       "geo/geosite/cn.srs",
			"private":      "geo/geosite/private.srs",
			"gfw":          "geo/geosite/gfw.srs",
			"tld-not-cn":   "geo/geosite/tld-!cn.srs",
			"telegramcidr": "geo/geoip/telegram.srs",
			"cncidr":       "geo/geoip/cn.srs",
			"lancidr":      "geo/geoip/private.srs",
			"applications": "geo/geosite/category-games@cn.srs",
		}
		if mapped, ok := knownMappings[filename]; ok {
			return metaRulesURL(mapped)
		}
	}

	if strings.HasSuffix(url, ".srs") {
		return url
	}

	// blackmatrix7 Clash .list rule-providers -> closest MetaCubeX geosite .srs
	if strings.Contains(url, "blackmatrix7/ios_rule_script") {
		blackmatrixMappings := map[string]string{
			"/Clash/Claude/Claude.list":     "geo/geosite/anthropic.srs",
			"/Clash/OpenAI/OpenAI.list":     "geo/geosite/openai.srs",
			"/Clash/Gemini/Gemini.list":     "geo/geosite/google-gemini.srs",
			"/Clash/Copilot/Copilot.list":   "geo/geosite/github-copilot.srs",
			"/Clash/Telegram/Telegram.list": "geo/geosite/telegram.srs",
			"/Clash/YouTube/YouTube.list":   "geo/geosite/youtube.srs",
			"/Clash/Google/Google.list":     "geo/geosite/google.srs",
			"/Clash/GitHub/GitHub.list":     "geo/geosite/github.srs",
			"/Clash/Netflix/Netflix.list":   "geo/geosite/netflix.srs",
		}
		for suffix, mapped := range blackmatrixMappings {
			if strings.HasSuffix(url, suffix) {
				return metaRulesURL(mapped)
			}
		}
	}

	// MetaCubeX meta-rules-dat yaml/list sources have a 1:1 .srs twin on the sing branch
	const metaYamlPrefix = "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/"
	if strings.HasPrefix(url, metaYamlPrefix) {
		path := strings.TrimPrefix(url, metaYamlPrefix)
		path = strings.TrimSuffix(strings.TrimSuffix(path, ".yaml"), ".list")
		return metaRulesURL(path + ".srs")
	}

	return ""
}
