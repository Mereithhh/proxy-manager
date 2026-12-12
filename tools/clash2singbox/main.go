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

// ConvertOptions controls sing-box client profile generation.
type ConvertOptions struct {
	Mode        string // "both" (default: tun + mixed), "tun" (mobile/SFM/SFI), "mixed" (desktop proxy only)
	FakeIP      bool   // enable native sing-box 1.14 fakeip DNS for TUN mode
	StrictRoute bool   // enable strict_route on TUN inbound
}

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

// SingBoxConfig represents the sing-box 1.14 JSON configuration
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
	Inet4Range     string `json:"inet4_range,omitempty"`
	Inet6Range     string `json:"inet6_range,omitempty"`
}

type SingBoxDNSRule struct {
	Server        string   `json:"server,omitempty"`
	ClashMode     string   `json:"clash_mode,omitempty"`
	Domain        []string `json:"domain,omitempty"`
	DomainSuffix  []string `json:"domain_suffix,omitempty"`
	DomainKeyword []string `json:"domain_keyword,omitempty"`
	RuleSet       []string `json:"rule_set,omitempty"`
	QueryType     []string `json:"query_type,omitempty"`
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
	Type          string             `json:"type,omitempty"`
	Mode          string             `json:"mode,omitempty"`
	Invert        bool               `json:"invert,omitempty"`
	Rules         []SingBoxRouteRule `json:"rules,omitempty"`
	Protocol      []string           `json:"protocol,omitempty"`
	Network       []string           `json:"network,omitempty"`
	Domain        []string           `json:"domain,omitempty"`
	DomainSuffix  []string           `json:"domain_suffix,omitempty"`
	DomainKeyword []string           `json:"domain_keyword,omitempty"`
	DomainRegex   []string           `json:"domain_regex,omitempty"`
	IPCidr        []string           `json:"ip_cidr,omitempty"`
	SourceIPCidr  []string           `json:"source_ip_cidr,omitempty"`
	IPIsPrivate   bool               `json:"ip_is_private,omitempty"`
	ProcessName   []string           `json:"process_name,omitempty"`
	ProcessPath   []string           `json:"process_path,omitempty"`
	RuleSet       []string           `json:"rule_set,omitempty"`
	Port          []int              `json:"port,omitempty"`
	SourcePort    []int              `json:"source_port,omitempty"`
	ClashMode     string             `json:"clash_mode,omitempty"`
	Outbound      string             `json:"outbound,omitempty"`
	Action        string             `json:"action,omitempty"`
	Method        string             `json:"method,omitempty"`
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

// cache_file persists downloaded rule-sets, selector choices, and fakeip mappings.
type SingBoxCacheFile struct {
	Enabled     bool `json:"enabled"`
	StoreFakeIP bool `json:"store_fakeip,omitempty"`
}

type SingBoxClashAPI struct {
	ExternalController string `json:"external_controller"`
}

func main() {
	file := flag.String("f", "", "clash yaml config file path")
	mode := flag.String("mode", "both", "inbound mode: both | tun | mixed")
	fakeip := flag.Bool("fakeip", true, "enable native sing-box 1.14 fakeip DNS for TUN mode")
	strictRoute := flag.Bool("strict-route", false, "enable strict_route on TUN inbound")
	flag.Parse()

	if *file == "" {
		log.Fatal("Usage: clash2singbox -f <clash-config.yaml> [-mode both|tun|mixed] [-fakeip=true|false] [-strict-route=false]")
	}

	data, err := os.ReadFile(*file)
	if err != nil {
		log.Fatalf("Failed to read file: %v", err)
	}

	var clashCfg ClashConfig
	if err := yaml.Unmarshal(data, &clashCfg); err != nil {
		log.Fatalf("Failed to parse YAML: %v", err)
	}

	singboxCfg := convertConfigWithOptions(clashCfg, ConvertOptions{
		Mode:        *mode,
		FakeIP:      *fakeip,
		StrictRoute: *strictRoute,
	})

	output, err := json.MarshalIndent(singboxCfg, "", "  ")
	if err != nil {
		log.Fatalf("Failed to marshal JSON: %v", err)
	}

	fmt.Println(string(output))
}

func convertConfig(clash ClashConfig) SingBoxConfig {
	return convertConfigWithOptions(clash, ConvertOptions{
		Mode:   "both",
		FakeIP: true,
	})
}

func convertConfigWithOptions(clash ClashConfig, opts ConvertOptions) SingBoxConfig {
	mode := strings.ToLower(strings.TrimSpace(opts.Mode))
	if mode != "tun" && mode != "mixed" && mode != "both" {
		mode = "both"
	}
	ipv4Only := clash.DNS.IPv6 != nil && !*clash.DNS.IPv6
	useFakeIP := opts.FakeIP && mode != "mixed"

	var inbounds []SingBoxInbound
	if mode == "both" || mode == "tun" {
		tunAddr := []string{"172.19.0.1/30", "fdfe:dcba:9876::1/126"}
		if ipv4Only {
			tunAddr = []string{"172.19.0.1/30"}
		}
		inbounds = append(inbounds, SingBoxInbound{
			Type:        "tun",
			Tag:         "tun-in",
			Address:     tunAddr,
			AutoRoute:   true,
			StrictRoute: opts.StrictRoute,
			Stack:       "mixed",
		})
	}
	if mode == "both" || mode == "mixed" {
		inbounds = append(inbounds, SingBoxInbound{
			Type:           "mixed",
			Tag:            "mixed-in",
			Listen:         "127.0.0.1",
			ListenPort:     7890,
			SetSystemProxy: mode == "mixed",
		})
	}

	cfg := SingBoxConfig{
		Log: SingBoxLog{
			Level:     "info",
			Timestamp: true,
		},
		Inbounds: inbounds,
		Experimental: SingBoxExperimental{
			ClashAPI: &SingBoxClashAPI{
				ExternalController: "127.0.0.1:9090",
			},
			CacheFile: &SingBoxCacheFile{
				Enabled:     true,
				StoreFakeIP: useFakeIP,
			},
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

	// Built-in direct outbound (sing-box >=1.11 replaces block/dns outbounds with route actions)
	outbounds = append(outbounds,
		map[string]interface{}{"type": "direct", "tag": "DIRECT"},
	)

	cfg.Outbounds = outbounds

	// Outbound tags that a DNS server may legally detour through
	knownOutbounds := map[string]bool{"DIRECT": true}
	primaryGlobal := ""
	for _, g := range clash.ProxyGroups {
		knownOutbounds[g.Name] = true
		if g.Type == "select" {
			if primaryGlobal == "" || g.Name == "PROXY" || g.Name == "Proxy" || strings.Contains(g.Name, "节点选择") {
				primaryGlobal = g.Name
			}
		}
	}
	for _, p := range clash.Proxies {
		knownOutbounds[p.Name] = true
	}

	// Convert rules in strict source order
	route, final := convertRules(clash.Rules, clash.RuleProviders)
	route.AutoDetectInterface = true
	if final != "" {
		route.Final = final
	} else if primaryGlobal != "" {
		route.Final = primaryGlobal
	} else {
		route.Final = "PROXY"
	}

	// Build DNS (derived from Clash DNS + native sing-box 1.14 fakeip for TUN)
	dns, dnsRuleSets := buildDNS(clash.DNS, knownOutbounds, route, useFakeIP, ipv4Only)
	if ipv4Only {
		dns.Strategy = "ipv4_only"
	}
	cfg.DNS = dns
	route.DefaultDomainResolver = "local-dns"

	have := make(map[string]bool, len(route.RuleSet))
	for _, rs := range route.RuleSet {
		have[rs.Tag] = true
	}
	dnsTags := make([]string, 0, len(dnsRuleSets))
	for tag := range dnsRuleSets {
		dnsTags = append(dnsTags, tag)
	}
	sortStrings(dnsTags)
	for _, tag := range dnsTags {
		if have[tag] {
			continue
		}
		route.RuleSet = append(route.RuleSet, SingBoxRuleSet{
			Tag: tag, Type: "remote", Format: "binary", URL: dnsRuleSets[tag], DownloadDetour: "DIRECT",
		})
	}
	pruneDNSRules(&cfg.DNS, route.RuleSet)

	// Prepend sniff + DNS hijack + clash_mode rules (sing-box >=1.11)
	head := []SingBoxRouteRule{
		{Action: "sniff"},
		{Protocol: []string{"dns"}, Action: "hijack-dns"},
		{ClashMode: "direct", Outbound: "DIRECT"},
	}
	if primaryGlobal != "" {
		head = append(head, SingBoxRouteRule{ClashMode: "global", Outbound: primaryGlobal})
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
		log.Printf("Warning: dropping dns server %s: unknown outbound %q", entry, detour)
		return SingBoxDNSServer{}, false
	}
	if detour == "DIRECT" {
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

// buildDNS translates the clash dns section into sing-box 1.14 DNS config with
// optional native fakeip support tailored for both domestic (final!=DIRECT) and
// overseas return-home (final==DIRECT) templates.
func buildDNS(
	clash ClashDNS,
	knownOutbounds map[string]bool,
	route SingBoxRoute,
	useFakeIP bool,
	ipv4Only bool,
) (SingBoxDNS, map[string]string) {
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
	detourByTag := map[string]string{"local-dns": ""}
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
		detourByTag[tag] = s.Detour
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
		dns.Final = addServer(SingBoxDNSServer{
			Type:           "https",
			Server:         "dns.google",
			DomainResolver: "local-dns",
			Detour:         detourIfKnown("PROXY", knownOutbounds),
		}, "proxy-dns")
		cn := addServer(SingBoxDNSServer{
			Type:           "https",
			Server:         "dns.alidns.com",
			DomainResolver: "local-dns",
		}, "direct-dns")
		dns.Rules = append(dns.Rules, SingBoxDNSRule{DomainSuffix: []string{"cn"}, Server: cn})
	}

	var fakeipQueryTypes []string
	if useFakeIP {
		fakeSrv := SingBoxDNSServer{
			Type:       "fakeip",
			Tag:        "fakeip-dns",
			Inet4Range: "198.18.0.0/15",
		}
		if !ipv4Only {
			fakeSrv.Inet6Range = "fc00::/18"
			fakeipQueryTypes = []string{"A", "AAAA"}
		} else {
			fakeipQueryTypes = []string{"A"}
		}
		dns.Servers = append(dns.Servers, fakeSrv)
	}

	// 1. Clash-mode DNS rules & LAN/Tailscale bypass (never fake-IP local/tailnet domains)
	dns.Rules = append(dns.Rules, SingBoxDNSRule{
		ClashMode: "direct",
		Server:    "local-dns",
	})
	if useFakeIP {
		dns.Rules = append(dns.Rules, SingBoxDNSRule{
			ClashMode: "global",
			QueryType: fakeipQueryTypes,
			Server:    "fakeip-dns",
		})
	}
	dns.Rules = append(dns.Rules, SingBoxDNSRule{
		DomainSuffix: []string{"local", "lan", "localhost", "home.arpa", "ts.net"},
		Server:       "local-dns",
	})

	// 2. Translate nameserver-policy rules from Clash YAML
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
		kind := ""
		for _, m := range strings.Split(k, ",") {
			m = strings.TrimSpace(m)
			switch {
			case strings.HasPrefix(m, "geosite:"), strings.HasPrefix(m, "rule-set:"):
				kind, m, _ = strings.Cut(m, ":")
			case strings.Contains(m, ":"):
				kind = ""
				continue
			case kind != "" && !strings.ContainsAny(m, ".+*"):
				// continuation of previous geosite:/rule-set: list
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
		// If this policy routes queries through a proxy outbound (e.g. geosite:cn -> doh.pub#回国)
		// and fakeip is active, return fakeip for A/AAAA so the remote proxy resolves natively at exit!
		if useFakeIP && detourByTag[srvTag] != "" {
			fakeRule := rule
			fakeRule.Server = "fakeip-dns"
			fakeRule.QueryType = fakeipQueryTypes
			dns.Rules = append(dns.Rules, fakeRule)
		}
		dns.Rules = append(dns.Rules, rule)
	}

	// 3. For domestic wall-bypass templates (route.Final != "DIRECT"), keep explicit DIRECT
	// domains on real DNS and route all remaining A/AAAA lookups to fakeip (zero DNS leak).
	if useFakeIP && route.Final != "DIRECT" {
		var directDomains, directSuffixes []string
		for _, r := range route.Rules {
			if r.Outbound == "DIRECT" {
				directDomains = append(directDomains, r.Domain...)
				directSuffixes = append(directSuffixes, r.DomainSuffix...)
			}
		}
		if len(directDomains) > 0 || len(directSuffixes) > 0 {
			dns.Rules = append(dns.Rules, SingBoxDNSRule{
				Domain:       dedupeStrings(directDomains),
				DomainSuffix: dedupeStrings(directSuffixes),
				Server:       "local-dns",
			})
		}
		dns.Rules = append(dns.Rules, SingBoxDNSRule{
			QueryType: fakeipQueryTypes,
			Server:    "fakeip-dns",
		})
	}

	return dns, ruleSets
}

func dedupeStrings(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, s := range in {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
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
			"tag":                         group.Name,
			"interrupt_exist_connections": false,
		}

		var outbounds []string
		outbounds = append(outbounds, group.Proxies...)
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

func parsePorts(val string) []int {
	var ports []int
	for _, p := range strings.Split(val, "/") {
		p = strings.TrimSpace(p)
		if n, err := strconv.Atoi(p); err == nil && n > 0 && n <= 65535 {
			ports = append(ports, n)
		}
	}
	return ports
}

// splitTopLevelComma splits a Clash rule string by commas outside parentheses,
// preserving logical rule expressions like AND,((DOMAIN-SUFFIX,a.com),(DOMAIN-KEYWORD,b)),DIRECT.
func splitTopLevelComma(s string) []string {
	var parts []string
	depth := 0
	start := 0
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		case ',':
			if depth == 0 {
				parts = append(parts, s[start:i])
				start = i + 1
			}
		}
	}
	parts = append(parts, s[start:])
	return parts
}

func applyAtomCondition(rule *SingBoxRouteRule, ruleType, value string, derivedRuleSets map[string]string) bool {
	switch ruleType {
	case "DOMAIN":
		rule.Domain = append(rule.Domain, value)
	case "DOMAIN-SUFFIX":
		rule.DomainSuffix = append(rule.DomainSuffix, value)
	case "DOMAIN-KEYWORD":
		rule.DomainKeyword = append(rule.DomainKeyword, value)
	case "DOMAIN-REGEX":
		rule.DomainRegex = append(rule.DomainRegex, value)
	case "IP-CIDR", "IP-CIDR6":
		rule.IPCidr = append(rule.IPCidr, value)
	case "SRC-IP-CIDR":
		rule.SourceIPCidr = append(rule.SourceIPCidr, value)
	case "GEOIP":
		low := strings.ToLower(value)
		if low == "lan" || low == "private" {
			rule.IPIsPrivate = true
		} else {
			tag := "geoip-" + low
			derivedRuleSets[tag] = metaRulesURL("geo/geoip/" + low + ".srs")
			rule.RuleSet = append(rule.RuleSet, tag)
		}
	case "GEOSITE":
		low := strings.ToLower(value)
		tag := "geosite-" + low
		derivedRuleSets[tag] = metaRulesURL("geo/geosite/" + low + ".srs")
		rule.RuleSet = append(rule.RuleSet, tag)
	case "SRC-PORT":
		rule.SourcePort = append(rule.SourcePort, parsePorts(value)...)
	case "DST-PORT":
		rule.Port = append(rule.Port, parsePorts(value)...)
	case "NETWORK":
		rule.Network = append(rule.Network, strings.ToLower(value))
	case "PROCESS-NAME":
		rule.ProcessName = append(rule.ProcessName, value)
	case "PROCESS-PATH":
		rule.ProcessPath = append(rule.ProcessPath, value)
	case "RULE-SET":
		rule.RuleSet = append(rule.RuleSet, value)
	default:
		return false
	}
	return true
}

func isRuleEmpty(r SingBoxRouteRule) bool {
	return len(r.Rules) == 0 &&
		r.Domain == nil &&
		r.DomainSuffix == nil &&
		r.DomainKeyword == nil &&
		r.DomainRegex == nil &&
		r.IPCidr == nil &&
		r.SourceIPCidr == nil &&
		!r.IPIsPrivate &&
		r.ProcessName == nil &&
		r.ProcessPath == nil &&
		r.RuleSet == nil &&
		r.Port == nil &&
		r.SourcePort == nil &&
		r.Network == nil &&
		r.Protocol == nil
}

// parseLogicalExpr parses Clash AND/OR/NOT rule conditions such as:
// ((DOMAIN-SUFFIX,example.com),(DOMAIN-KEYWORD,nav))
func parseLogicalExpr(ruleType, expr string, derivedRuleSets map[string]string) (SingBoxRouteRule, bool) {
	expr = strings.TrimSpace(expr)
	if !strings.HasPrefix(expr, "(") || !strings.HasSuffix(expr, ")") {
		return SingBoxRouteRule{}, false
	}
	inner := strings.TrimSpace(expr[1 : len(expr)-1])
	chunks := splitTopLevelComma(inner)

	var subRules []SingBoxRouteRule
	for _, ch := range chunks {
		ch = strings.TrimSpace(ch)
		if !strings.HasPrefix(ch, "(") || !strings.HasSuffix(ch, ")") {
			continue
		}
		body := strings.TrimSpace(ch[1 : len(ch)-1])
		subParts := splitTopLevelComma(body)
		if len(subParts) < 2 {
			continue
		}
		subType := strings.TrimSpace(subParts[0])
		subVal := strings.TrimSpace(subParts[1])
		if subType == "AND" || subType == "OR" || subType == "NOT" {
			if nested, ok := parseLogicalExpr(subType, subVal, derivedRuleSets); ok {
				subRules = append(subRules, nested)
			}
			continue
		}
		var atom SingBoxRouteRule
		if applyAtomCondition(&atom, subType, subVal, derivedRuleSets) && !isRuleEmpty(atom) {
			subRules = append(subRules, atom)
		}
	}

	if len(subRules) == 0 {
		return SingBoxRouteRule{}, false
	}

	switch ruleType {
	case "AND":
		return SingBoxRouteRule{Type: "logical", Mode: "and", Rules: subRules}, true
	case "OR":
		return SingBoxRouteRule{Type: "logical", Mode: "or", Rules: subRules}, true
	case "NOT":
		if len(subRules) == 1 {
			subRules[0].Invert = true
			return subRules[0], true
		}
		return SingBoxRouteRule{Type: "logical", Mode: "and", Invert: true, Rules: subRules}, true
	default:
		return SingBoxRouteRule{}, false
	}
}

func convertRules(rules []string, ruleProviders map[string]RuleProvider) (SingBoxRoute, string) {
	var route SingBoxRoute
	final := ""

	// Merge only contiguous simple rules with the same (ruleType, outbound) so rule
	// precedence is strictly preserved across intervening rules.
	type ruleKey struct {
		ruleType string
		outbound string
	}
	var pending []*SingBoxRouteRule
	var lastKey ruleKey
	hasLast := false
	derivedRuleSets := make(map[string]string)

	for _, rule := range rules {
		parts := splitTopLevelComma(rule)
		if len(parts) < 2 {
			continue
		}

		ruleType := strings.TrimSpace(parts[0])
		if ruleType == "MATCH" {
			final = strings.TrimSpace(parts[1])
			continue
		}
		if len(parts) < 3 {
			continue
		}

		value := strings.TrimSpace(parts[1])
		outbound := strings.TrimSpace(parts[len(parts)-1])
		if outbound == "no-resolve" {
			if len(parts) >= 4 {
				outbound = strings.TrimSpace(parts[len(parts)-2])
			} else {
				continue
			}
		}

		if ruleType == "AND" || ruleType == "OR" || ruleType == "NOT" {
			if logical, ok := parseLogicalExpr(ruleType, value, derivedRuleSets); ok {
				logical.Outbound = outbound
				pending = append(pending, &logical)
				hasLast = false
			} else {
				log.Printf("Warning: failed to parse logical rule: %s", rule)
			}
			continue
		}

		// GEOIP,LAN/PRIVATE maps to native ip_is_private (cannot merge with geoip-cn)
		effectiveType := ruleType
		if ruleType == "GEOIP" && (strings.EqualFold(value, "lan") || strings.EqualFold(value, "private")) {
			effectiveType = "IP-IS-PRIVATE"
		}

		key := ruleKey{ruleType: effectiveType, outbound: outbound}
		var existing *SingBoxRouteRule
		if hasLast && lastKey == key {
			existing = pending[len(pending)-1]
		} else {
			existing = &SingBoxRouteRule{Outbound: outbound}
			pending = append(pending, existing)
			lastKey = key
			hasLast = true
		}

		if !applyAtomCondition(existing, ruleType, value, derivedRuleSets) {
			log.Printf("Warning: unsupported rule type %s", ruleType)
		}
	}

	// Build route rules in strict source order
	for _, rule := range pending {
		if isRuleEmpty(*rule) {
			continue
		}
		switch rule.Outbound {
		case "REJECT":
			rule.Outbound = ""
			rule.Action = "reject"
		case "REJECT-DROP":
			rule.Outbound = ""
			rule.Action = "reject"
			rule.Method = "drop"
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

	// Prune dangling rule-set references recursively
	available := make(map[string]bool, len(route.RuleSet))
	for _, rs := range route.RuleSet {
		available[rs.Tag] = true
	}
	route.Rules = pruneRouteRules(route.Rules, available)

	return route, final
}

func pruneRouteRules(rules []SingBoxRouteRule, available map[string]bool) []SingBoxRouteRule {
	kept := make([]SingBoxRouteRule, 0, len(rules))
	for _, rule := range rules {
		if len(rule.Rules) > 0 {
			rule.Rules = pruneRouteRules(rule.Rules, available)
			if len(rule.Rules) == 0 {
				continue
			}
		}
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
			if isRuleEmpty(rule) {
				continue
			}
		}
		kept = append(kept, rule)
	}
	return kept
}

// pruneDNSRules drops dns rules that reference rule-sets absent from route.rule_set.
func pruneDNSRules(dns *SingBoxDNS, ruleSets []SingBoxRuleSet) {
	available := make(map[string]bool, len(ruleSets))
	for _, rs := range ruleSets {
		available[rs.Tag] = true
	}
	kept := dns.Rules[:0]
	for _, r := range dns.Rules {
		if r.RuleSet != nil {
			var live []string
			for _, tag := range r.RuleSet {
				if available[tag] {
					live = append(live, tag)
				} else {
					log.Printf("Warning: dropping dns rule reference to unavailable rule-set %s", tag)
				}
			}
			r.RuleSet = live
			if r.RuleSet == nil && r.Domain == nil && r.DomainSuffix == nil && r.DomainKeyword == nil && r.ClashMode == "" && r.QueryType == nil {
				continue
			}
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
