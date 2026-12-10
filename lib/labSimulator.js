// Interactive Practicals Lab Scenarios & CLI Simulator for CSE306 Practicals

const LAB_MISSIONS = [
  {
    id: "lab-cmd-1",
    title: "Network Diagnostics CLI (DOS / PC Terminal)",
    unit: "practicals",
    points: 25,
    prompt: "Inspect your PC's IP configuration, check the ARP cache, test connectivity to gateway 192.168.10.1, trace the route to 8.8.8.8, and resolve `forouzan.edu` via DNS.",
    requiredCommands: ["ipconfig", "arp -a", "ping 192.168.10.1", "tracert 8.8.8.8", "nslookup forouzan.edu"],
    hint: "Try: ipconfig, arp -a, ping 192.168.10.1, tracert 8.8.8.8, nslookup forouzan.edu",
  },
  {
    id: "lab-rip-2",
    title: "Cisco IOS: Classless RIPv2 for VLSM Subnets",
    unit: "practicals",
    points: 35,
    prompt: "Configure Router R1 for classless dynamic routing using RIPv2 on networks `192.168.1.0` and `10.0.0.0`, disabling automatic classful summarization.",
    requiredCommands: ["enable", "configure terminal", "router rip", "version 2", "no auto-summary", "network 192.168.1.0"],
    hint: "Sequence: enable -> configure terminal -> router rip -> version 2 -> no auto-summary -> network 192.168.1.0",
  },
  {
    id: "lab-dhcp-3",
    title: "Cisco IOS: LAN DHCP Server Pool Setup",
    unit: "practicals",
    points: 30,
    prompt: "Exclude router IP `192.168.20.1`, create a DHCP pool named `LAN_POOL`, set network `192.168.20.0 255.255.255.0`, and configure `default-router 192.168.20.1`.",
    requiredCommands: [
      "ip dhcp excluded-address 192.168.20.1",
      "ip dhcp pool LAN_POOL",
      "network 192.168.20.0 255.255.255.0",
      "default-router 192.168.20.1",
    ],
    hint: "Use: ip dhcp excluded-address 192.168.20.1, then ip dhcp pool LAN_POOL, network ..., default-router ...",
  },
  {
    id: "lab-ipv6-4",
    title: "Cisco IOS: IPv6 Addressing & Static Routing",
    unit: "practicals",
    points: 35,
    prompt: "Enable IPv6 routing globally, enter interface `g0/0`, assign `2001:db8:1::1/64`, bring the port up, and add an IPv6 static route to `2001:db8:2::/64` via `2001:db8:1::2`.",
    requiredCommands: [
      "ipv6 unicast-routing",
      "interface g0/0",
      "ipv6 address 2001:db8:1::1/64",
      "no shutdown",
      "ipv6 route 2001:db8:2::/64 2001:db8:1::2",
    ],
    hint: "ipv6 unicast-routing -> interface g0/0 -> ipv6 address ... -> no shutdown -> ipv6 route ...",
  },
];

function evaluateCliCommand(rawCmd) {
  const cmd = String(rawCmd || "").trim();
  const low = cmd.toLowerCase();

  if (!cmd) return { output: "", matchedToken: null };
  if (low === "help" || low === "?") {
    return {
      output: [
        "Available Lab Commands:",
        "  PC/DOS: ipconfig | ipconfig /all | ping <ip> | tracert <ip> | arp -a | netstat -r | nslookup <domain>",
        "  Cisco IOS: enable | configure terminal | interface g0/0 | ip address <ip> <mask> | no shutdown",
        "             ip route <net> <mask> <nexthop> | router rip | version 2 | no auto-summary | network <net>",
        "             ip dhcp excluded-address <ip> | ip dhcp pool <name> | default-router <ip>",
        "             ipv6 unicast-routing | ipv6 address <prefix> | ipv6 route <prefix> <nexthop> | show ip route",
      ].join("\n"),
      matchedToken: null,
    };
  }

  if (low.startsWith("ipconfig")) {
    return {
      output: [
        "Ethernet adapter Local Area Connection:",
        "   IPv4 Address. . . . . . . . . . . : 192.168.10.25",
        "   Subnet Mask . . . . . . . . . . . : 255.255.255.0",
        "   Default Gateway . . . . . . . . . : 192.168.10.1",
        "   DNS Server  . . . . . . . . . . . : 192.168.10.2",
      ].join("\n"),
      matchedToken: "ipconfig",
    };
  }

  if (low === "arp -a" || low === "arp") {
    return {
      output: [
        "Interface: 192.168.10.25 --- 0x4",
        "  Internet Address      Physical Address      Type",
        "  192.168.10.1          00-1a-2b-3c-4d-01     dynamic",
        "  192.168.10.2          00-1a-2b-3c-4d-02     dynamic",
      ].join("\n"),
      matchedToken: "arp -a",
    };
  }

  if (low.startsWith("ping ")) {
    const target = cmd.split(/\s+/)[1] || "192.168.10.1";
    return {
      output: [
        `Pinging ${target} with 32 bytes of data:`,
        `Reply from ${target}: bytes=32 time=2ms TTL=64`,
        `Reply from ${target}: bytes=32 time=1ms TTL=64`,
        `Reply from ${target}: bytes=32 time=2ms TTL=64`,
        `Reply from ${target}: bytes=32 time=1ms TTL=64`,
        `Packets: Sent = 4, Received = 4, Lost = 0 (0% loss)`,
      ].join("\n"),
      matchedToken: `ping ${target}`,
    };
  }

  if (low.startsWith("tracert ") || low.startsWith("traceroute ")) {
    const target = cmd.split(/\s+/)[1] || "8.8.8.8";
    return {
      output: [
        `Tracing route to ${target} over a maximum of 30 hops:`,
        `  1    1 ms    1 ms    1 ms  192.168.10.1 (R1-Gateway)`,
        `  2    8 ms    7 ms    8 ms  10.12.0.2 (ISP-Core)`,
        `  3   15 ms   14 ms   15 ms  ${target}`,
        `Trace complete.`,
      ].join("\n"),
      matchedToken: `tracert ${target}`,
    };
  }

  if (low.startsWith("nslookup ")) {
    const domain = cmd.split(/\s+/)[1] || "forouzan.edu";
    return {
      output: [
        `Server:  dns.cse306.lab`,
        `Address: 192.168.10.2`,
        `Name:    ${domain}`,
        `Address: 203.0.113.42`,
      ].join("\n"),
      matchedToken: `nslookup ${domain}`,
    };
  }

  if (low.startsWith("netstat")) {
    return {
      output: [
        "Active Connections",
        "  Proto  Local Address          Foreign Address        State",
        "  TCP    192.168.10.25:51432    203.0.113.42:443       ESTABLISHED",
        "  TCP    192.168.10.25:51439    192.168.10.2:21        ESTABLISHED",
        "  UDP    0.0.0.0:68             *:*                    DHCP-Client",
      ].join("\n"),
      matchedToken: "netstat",
    };
  }

  // Cisco IOS responses
  if (low === "enable" || low === "en") {
    return { output: "Router#", matchedToken: "enable" };
  }
  if (low === "configure terminal" || low === "conf t") {
    return { output: "Enter configuration commands, one per line. End with CNTL/Z.\nRouter(config)#", matchedToken: "configure terminal" };
  }
  if (low === "router rip") {
    return { output: "Router(config-router)#", matchedToken: "router rip" };
  }
  if (low === "version 2" || low === "ver 2") {
    return { output: "Router(config-router)# [RIPv2 enabled — VLSM/CIDR masks included in updates]", matchedToken: "version 2" };
  }
  if (low === "no auto-summary" || low === "no auto") {
    return { output: "Router(config-router)# [Classless route advertisement active]", matchedToken: "no auto-summary" };
  }
  if (low.startsWith("network ")) {
    const arg = cmd.slice(8).trim();
    return { output: `OK: Network ${arg} applied.`, matchedToken: `network ${arg}` };
  }
  if (low.startsWith("ip dhcp excluded-address ")) {
    return { output: `Router(config)# [Reserved static range: ${cmd.slice(25).trim()}]`, matchedToken: cmd };
  }
  if (low.startsWith("ip dhcp pool ")) {
    return { output: `Router(dhcp-config)# [Pool ${cmd.slice(13).trim()} created]`, matchedToken: cmd };
  }
  if (low.startsWith("default-router ")) {
    return { output: `Router(dhcp-config)# [Default gateway set to ${cmd.slice(15).trim()}]`, matchedToken: cmd };
  }
  if (low === "ipv6 unicast-routing") {
    return { output: "Router(config)# [Global IPv6 forwarding enabled]", matchedToken: "ipv6 unicast-routing" };
  }
  if (low.startsWith("interface ") || low.startsWith("int ")) {
    const intf = cmd.split(/\s+/)[1] || "g0/0";
    return { output: `Router(config-if)# [Selected interface ${intf}]`, matchedToken: `interface ${intf}` };
  }
  if (low.startsWith("ipv6 address ")) {
    return { output: `Router(config-if)# [Assigned IPv6 ${cmd.slice(13).trim()}]`, matchedToken: cmd };
  }
  if (low === "no shutdown" || low === "no shut") {
    return { output: "%LINK-5-CHANGED: Interface changed state to up\n%LINEPROTO-5-UPDOWN: Line protocol changed state to up", matchedToken: "no shutdown" };
  }
  if (low.startsWith("ipv6 route ")) {
    return { output: `Router(config)# [Static IPv6 route installed: ${cmd.slice(11).trim()}]`, matchedToken: cmd };
  }
  if (low.startsWith("ip route ")) {
    return { output: `Router(config)# [Static IPv4 route installed: ${cmd.slice(9).trim()}]`, matchedToken: cmd };
  }
  if (low === "show ip route" || low === "sh ip route") {
    return {
      output: [
        "Codes: C - connected, S - static, R - RIP, O - OSPF",
        "C    192.168.1.0/24 is directly connected, GigabitEthernet0/0",
        "R    192.168.2.0/26 [120/1] via 10.0.0.2, 00:00:12, Serial0/0/0",
        "S    172.16.0.0/16 [1/0] via 10.0.0.2",
      ].join("\n"),
      matchedToken: "show ip route",
    };
  }

  return {
    output: `% Unknown or simulated command: "${cmd}". Type "help" for supported CSE306 DOS & Cisco IOS commands.`,
    matchedToken: null,
  };
}

module.exports = { LAB_MISSIONS, evaluateCliCommand };
