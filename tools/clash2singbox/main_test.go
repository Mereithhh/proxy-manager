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
		"GEOSITE,cn,回国",
		"GEOSITE,geolocation-!cn,DIRECT",
		"DST-PORT,22/222/17422,DIRECT",
		"GEOIP,CN,回国",
		"MATCH,DIRECT",
	}

	route, final := convertRules(rules, nil)
	if final != "DIRECT" {
		t.Fatalf("expected final DIRECT, got %q", final)
	}
	if len(route.Rules) != 6 {
		t.Fatalf("expected 6 route rules preserving order, got %d: %+v", len(route.Rules), route.Rules)
	}
	// Rule 0: contiguous DST-PORT DIRECT merged
	if !reflect.DeepEqual(route.Rules[0].Port, []int{51821, 51820}) {
		t.Fatalf("rule 0 ports = %v", route.Rules[0].Port)
	}
	// Rule 1: Tailscale IP-CIDR stays BEFORE later DST-PORT 22/222/17422!
	if !reflect.DeepEqual(route.Rules[1].IPCidr, []string{"100.64.0.0/24"}) || route.Rules[1].Outbound != "TailscaleEgressSG" {
		t.Fatalf("rule 1 ip_cidr = %+v", route.Rules[1])
	}
	// Rule 4: Slash-separated DST-PORT stays AFTER geolocation-!cn and Tailscale!
	if !reflect.DeepEqual(route.Rules[4].Port, []int{22, 222, 17422}) || route.Rules[4].Outbound != "DIRECT" {
		t.Fatalf("rule 4 ports = %+v", route.Rules[4])
	}
	// Rule 5: GEOIP,CN stays at the end
	if !reflect.DeepEqual(route.Rules[5].RuleSet, []string{"geoip-cn"}) {
		t.Fatalf("rule 5 rule_set = %+v", route.Rules[5])
	}
	// Deterministic sorted RuleSet order
	tags := make([]string, len(route.RuleSet))
	for i, rs := range route.RuleSet {
		tags[i] = rs.Tag
	}
	wantTags := []string{"geoip-cn", "geosite-cn", "geosite-geolocation-!cn"}
	if !reflect.DeepEqual(tags, wantTags) {
		t.Fatalf("expected sorted rule_set %v, got %v", wantTags, tags)
	}
}
