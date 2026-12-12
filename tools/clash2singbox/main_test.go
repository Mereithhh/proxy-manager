package main

import (
	"reflect"
	"testing"
)

func TestConvertRulesPreservesOrderAndSlashPorts(t *testing.T) {
	rules := []string{
		"DST-PORT,51821,DIRECT",
		"DST-PORT,51820,DIRECT",
		"IP-CIDR,100.64.0.0/24,TailscaleEgressSG,no-resolve",
		"AND,((DOMAIN-SUFFIX,example.com),(DOMAIN-KEYWORD,nav)),DIRECT",
		"GEOSITE,cn,回国",
		"GEOSITE,geolocation-!cn,DIRECT",
		"GEOIP,PRIVATE,DIRECT,no-resolve",
		"DST-PORT,22/222/17422,DIRECT",
		"GEOIP,CN,回国",
		"MATCH,DIRECT",
	}

	route, final := convertRules(rules, nil)
	if final != "DIRECT" {
		t.Fatalf("expected final DIRECT, got %q", final)
	}
	if len(route.Rules) != 8 {
		t.Fatalf("expected 8 route rules preserving order, got %d: %+v", len(route.Rules), route.Rules)
	}
	// Rule 0: contiguous DST-PORT DIRECT merged
	if !reflect.DeepEqual(route.Rules[0].Port, []int{51821, 51820}) {
		t.Fatalf("rule 0 ports = %v", route.Rules[0].Port)
	}
	// Rule 1: Tailscale IP-CIDR stays BEFORE later DST-PORT 22/222/17422!
	if !reflect.DeepEqual(route.Rules[1].IPCidr, []string{"100.64.0.0/24"}) || route.Rules[1].Outbound != "TailscaleEgressSG" {
		t.Fatalf("rule 1 ip_cidr = %+v", route.Rules[1])
	}
	// Rule 2: Logical AND rule preserved cleanly!
	if route.Rules[2].Type != "logical" || route.Rules[2].Mode != "and" || len(route.Rules[2].Rules) != 2 || route.Rules[2].Outbound != "DIRECT" {
		t.Fatalf("rule 2 logical AND = %+v", route.Rules[2])
	}
	if !reflect.DeepEqual(route.Rules[2].Rules[0].DomainSuffix, []string{"example.com"}) ||
		!reflect.DeepEqual(route.Rules[2].Rules[1].DomainKeyword, []string{"nav"}) {
		t.Fatalf("rule 2 sub-rules = %+v", route.Rules[2].Rules)
	}
	// Rule 5: GEOIP,PRIVATE uses native ip_is_private (no remote geoip-private.srs download!)
	if !route.Rules[5].IPIsPrivate || route.Rules[5].Outbound != "DIRECT" {
		t.Fatalf("rule 5 ip_is_private = %+v", route.Rules[5])
	}
	// Rule 6: Slash-separated DST-PORT stays AFTER geolocation-!cn and Tailscale!
	if !reflect.DeepEqual(route.Rules[6].Port, []int{22, 222, 17422}) || route.Rules[6].Outbound != "DIRECT" {
		t.Fatalf("rule 6 ports = %+v", route.Rules[6])
	}
	// Rule 7: GEOIP,CN stays at the end
	if !reflect.DeepEqual(route.Rules[7].RuleSet, []string{"geoip-cn"}) {
		t.Fatalf("rule 7 rule_set = %+v", route.Rules[7])
	}
	// Deterministic sorted RuleSet order (and geoip-private is NOT needed!)
	tags := make([]string, len(route.RuleSet))
	for i, rs := range route.RuleSet {
		tags[i] = rs.Tag
	}
	wantTags := []string{"geoip-cn", "geosite-cn", "geosite-geolocation-!cn"}
	if !reflect.DeepEqual(tags, wantTags) {
		t.Fatalf("expected sorted rule_set %v, got %v", wantTags, tags)
	}
}

func TestFakeIPAndClashMode(t *testing.T) {
	ipv6False := false
	clash := ClashConfig{
		ProxyGroups: []ProxyGroup{
			{Name: "PROXY", Type: "select", Proxies: []string{"DIRECT"}},
			{Name: "回国", Type: "url-test", Proxies: []string{"DIRECT"}, Interval: 300},
		},
		DNS: ClashDNS{
			IPv6:              &ipv6False,
			DefaultNameserver: []string{"1.1.1.1"},
			Nameserver:        []string{"tls://1.1.1.1"},
			NameserverPolicy: map[string]interface{}{
				"geosite:cn": "https://doh.pub/dns-query#回国",
			},
		},
		Rules: []string{
			"GEOSITE,cn,回国",
			"MATCH,DIRECT",
		},
	}

	cfg := convertConfigWithOptions(clash, ConvertOptions{Mode: "both", FakeIP: true})
	if len(cfg.Inbounds) != 2 || cfg.Inbounds[0].Type != "tun" || cfg.Inbounds[1].Type != "mixed" {
		t.Fatalf("expected tun + mixed inbounds, got %+v", cfg.Inbounds)
	}
	if !cfg.Experimental.CacheFile.StoreFakeIP {
		t.Fatalf("expected store_fakeip enabled")
	}
	hasFakeIPServer := false
	for _, s := range cfg.DNS.Servers {
		if s.Type == "fakeip" && s.Tag == "fakeip-dns" && s.Inet4Range == "198.18.0.0/15" && s.Inet6Range == "" {
			hasFakeIPServer = true
		}
	}
	if !hasFakeIPServer {
		t.Fatalf("expected ipv4-only fakeip-dns server, got %+v", cfg.DNS.Servers)
	}
	// Check clash_mode rules present at head
	hasDirectMode, hasGlobalMode := false, false
	for _, r := range cfg.Route.Rules {
		if r.ClashMode == "direct" && r.Outbound == "DIRECT" {
			hasDirectMode = true
		}
		if r.ClashMode == "global" && r.Outbound == "PROXY" {
			hasGlobalMode = true
		}
	}
	if !hasDirectMode || !hasGlobalMode {
		t.Fatalf("expected clash_mode direct & global rules, got %+v", cfg.Route.Rules[:5])
	}
}
