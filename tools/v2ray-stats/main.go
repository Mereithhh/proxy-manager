package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/encoding"
)

// Minimal hand-coded protobuf wire encoder/decoder for
// v2ray.core.app.stats.command.StatsService/QueryStats so we need zero protoc codegen.
//
// message QueryStatsRequest { string pattern = 1; bool reset = 2; }
// message Stat { string name = 1; int64 value = 2; }
// message QueryStatsResponse { repeated Stat stat = 1; }

type rawBytes []byte

type rawCodec struct{}

func (rawCodec) Name() string { return "proto" }
func (rawCodec) Marshal(v any) ([]byte, error) {
	b, ok := v.(*rawBytes)
	if !ok {
		return nil, fmt.Errorf("unexpected marshal type %T", v)
	}
	return *b, nil
}
func (rawCodec) Unmarshal(data []byte, v any) error {
	b, ok := v.(*rawBytes)
	if !ok {
		return fmt.Errorf("unexpected unmarshal type %T", v)
	}
	cp := make([]byte, len(data))
	copy(cp, data)
	*b = cp
	return nil
}

func appendVarint(b []byte, v uint64) []byte {
	for v >= 0x80 {
		b = append(b, byte(v)|0x80)
		v >>= 7
	}
	return append(b, byte(v))
}

func readVarint(b []byte, pos int) (uint64, int, bool) {
	var x uint64
	var s uint
	for pos < len(b) {
		c := b[pos]
		pos++
		if c < 0x80 {
			return x | uint64(c)<<s, pos, true
		}
		x |= uint64(c&0x7f) << s
		s += 7
		if s >= 64 {
			return 0, pos, false
		}
	}
	return 0, pos, false
}

func encodeQueryStatsRequest(pattern string, reset bool) rawBytes {
	var out []byte
	if pattern != "" {
		out = append(out, (1<<3)|2)
		out = appendVarint(out, uint64(len(pattern)))
		out = append(out, pattern...)
	}
	if reset {
		out = append(out, (2<<3)|0, 1)
	}
	return rawBytes(out)
}

type statItem struct {
	Name  string
	Value int64
}

func decodeStat(b []byte) statItem {
	var item statItem
	pos := 0
	for pos < len(b) {
		tag, next, ok := readVarint(b, pos)
		if !ok {
			break
		}
		pos = next
		fieldNum := tag >> 3
		wireType := tag & 7
		switch wireType {
		case 0:
			val, n2, ok2 := readVarint(b, pos)
			if !ok2 {
				return item
			}
			pos = n2
			if fieldNum == 2 {
				item.Value = int64(val)
			}
		case 2:
			ln, n2, ok2 := readVarint(b, pos)
			if !ok2 || n2+int(ln) > len(b) {
				return item
			}
			chunk := b[n2 : n2+int(ln)]
			pos = n2 + int(ln)
			if fieldNum == 1 {
				item.Name = string(chunk)
			}
		case 1:
			pos += 8
		case 5:
			pos += 4
		default:
			return item
		}
	}
	return item
}

func decodeQueryStatsResponse(b []byte) []statItem {
	var items []statItem
	pos := 0
	for pos < len(b) {
		tag, next, ok := readVarint(b, pos)
		if !ok {
			break
		}
		pos = next
		fieldNum := tag >> 3
		wireType := tag & 7
		switch wireType {
		case 2:
			ln, n2, ok2 := readVarint(b, pos)
			if !ok2 || n2+int(ln) > len(b) {
				return items
			}
			chunk := b[n2 : n2+int(ln)]
			pos = n2 + int(ln)
			if fieldNum == 1 {
				items = append(items, decodeStat(chunk))
			}
		case 0:
			_, n2, ok2 := readVarint(b, pos)
			if !ok2 {
				return items
			}
			pos = n2
		case 1:
			pos += 8
		case 5:
			pos += 4
		default:
			return items
		}
	}
	return items
}

type userDelta struct {
	SubID         string `json:"subId"`
	UploadBytes   int64  `json:"uploadBytes"`
	DownloadBytes int64  `json:"downloadBytes"`
}

func main() {
	addr := flag.String("addr", "127.0.0.1:10085", "sing-box v2ray_api gRPC address")
	pattern := flag.String("pattern", "user>>>", "stats name filter pattern")
	reset := flag.Bool("reset", true, "reset counters after query")
	timeout := flag.Duration("timeout", 3*time.Second, "RPC timeout")
	flag.Parse()

	encoding.RegisterCodec(rawCodec{})

	ctx, cancel := context.WithTimeout(context.Background(), *timeout)
	defer cancel()

	conn, err := grpc.NewClient(
		*addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithDefaultCallOptions(grpc.ForceCodec(rawCodec{})),
	)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		fmt.Println("[]")
		os.Exit(1)
	}
	defer conn.Close()

	req := encodeQueryStatsRequest(*pattern, *reset)
	var resp rawBytes
	if err := conn.Invoke(ctx, "/v2ray.core.app.stats.command.StatsService/QueryStats", &req, &resp); err != nil {
		fmt.Fprintln(os.Stderr, err)
		fmt.Println("[]")
		os.Exit(1)
	}

	stats := decodeQueryStatsResponse(resp)
	byUser := map[string]*userDelta{}
	for _, st := range stats {
		// Format: user>>><name>>>>traffic>>>uplink|downlink
		parts := strings.Split(st.Name, ">>>")
		if len(parts) != 4 || parts[0] != "user" || parts[2] != "traffic" {
			continue
		}
		uid := parts[1]
		d, ok := byUser[uid]
		if !ok {
			d = &userDelta{SubID: uid}
			byUser[uid] = d
		}
		if parts[3] == "uplink" {
			d.UploadBytes += st.Value
		} else if parts[3] == "downlink" {
			d.DownloadBytes += st.Value
		}
	}

	out := make([]userDelta, 0, len(byUser))
	for _, d := range byUser {
		if d.UploadBytes > 0 || d.DownloadBytes > 0 {
			out = append(out, *d)
		}
	}
	enc, _ := json.Marshal(out)
	fmt.Println(string(enc))
}
