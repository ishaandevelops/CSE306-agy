#!/usr/bin/env python3
"""Extract CSE306 syllabus, Forouzan 6e chapters, summaries, glossary, and practice sets."""
import json
import os
import re
import zipfile
from bs4 import BeautifulSoup

EPUB_PATH = (
    "/home/ishaanarora/ISE EBook Online Access for Data Communications and "
    "-- Forouzan, Behrouz A_; -- McGraw-Hill US Higher Ed ISE "
    "-- 2bf4651464ba3ee23c65324012a94d43 -- Anna’s Archive.epub"
)
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
os.makedirs(OUT_DIR, exist_ok=True)

# Mapping from Forouzan chapters (1-13) to CSE306 Syllabus Units
CHAPTER_TO_UNITS = {
    1: ["unit-1"],
    2: ["unit-2"],
    3: ["unit-2", "unit-3"],
    4: ["unit-3", "unit-6"],
    5: ["unit-2"],
    6: ["unit-1", "unit-3"],
    7: ["unit-3", "unit-4"],
    8: ["unit-4"],
    9: ["unit-5"],
    10: ["unit-6"],
    11: ["unit-6"],
    12: ["unit-6"],
    13: ["unit-6"],
}

SYLLABUS = {
    "courseCode": "CSE306",
    "courseTitle": "Computer Networks",
    "credits": {"L": 2, "T": 0, "P": 2, "Credits": 3},
    "session": "2026-27",
    "textbooks": [
        "Data Communications and Networking with TCP/IP Protocol Suite by Behrouz A. Forouzan, 6th Edition, McGraw Hill"
    ],
    "references": [
        "Computer Networks by Andrew S. Tanenbaum, Pearson"
    ],
    "courseOutcomes": [
        {"id": "CO1", "text": "Define network topologies, models and functionalities of different layers"},
        {"id": "CO2", "text": "Explain data communication and error handling in network"},
        {"id": "CO3", "text": "Utilize IP addressing in network setup and use of multiple access protocols in network"},
        {"id": "CO4", "text": "Examine different routing algorithms and identify IPv4/IPv6 headers and NAT techniques in network"},
        {"id": "CO5", "text": "Discuss transport layer protocols and congestion control concepts"},
        {"id": "CO6", "text": "Identify application layer protocols and wireless network standards"},
    ],
    "units": [
        {
            "id": "unit-1",
            "number": "Unit I",
            "title": "Introduction & Network Models",
            "co": ["CO1"],
            "chapters": [1, 6],
            "sections": [
                {
                    "name": "INTRODUCTION",
                    "topics": [
                        "Introduction to Computer Networks",
                        "Networks and Types (LAN, WAN, MAN, Internet)",
                        "Network hardware architecture & topologies (Mesh, Star, Bus, Ring, Tree, Hybrid)",
                        "Connecting devices: Hub, Switch, and Routers",
                        "Network software architecture, layers, and protocols",
                    ],
                },
                {
                    "name": "NETWORK MODELS",
                    "topics": [
                        "OSI Reference Model (7 Layers & responsibilities)",
                        "TCP/IP Protocol Suite (5 Layers & comparison with OSI)",
                        "Encapsulation, Decapsulation, and 4 levels of addressing",
                    ],
                },
            ],
        },
        {
            "id": "unit-2",
            "number": "Unit II",
            "title": "Physical Layer & Data Link Layer",
            "co": ["CO2"],
            "chapters": [2, 3],
            "sections": [
                {
                    "name": "PHYSICAL LAYER",
                    "topics": [
                        "Basics for Data Communications (Analog & Digital signals, Bit rate, Baud rate)",
                        "Transmission Media — Guided (Twisted-Pair, Coaxial, Fiber-Optic) and Unguided (Radio, Microwave, Infrared)",
                        "Transmission Impairments (Attenuation, Distortion, Noise) and Performance (Nyquist, Shannon, Latency, Throughput)",
                    ],
                },
                {
                    "name": "DATA LINK LAYER",
                    "topics": [
                        "Elementary Data-Link Protocols (Framing, Flow & Error Control, Stop-and-Wait, Piggybacking)",
                        "Error Detection and Correction: Hamming Code",
                        "Cyclic Redundancy Check (CRC)",
                        "Parity (Simple & Two-Dimensional) and Checksum",
                    ],
                },
            ],
        },
        {
            "id": "unit-3",
            "number": "Unit III",
            "title": "MAC Sublayer & IP Addressing",
            "co": ["CO3"],
            "chapters": [3, 4, 7],
            "sections": [
                {
                    "name": "MAC SUBLAYER",
                    "topics": [
                        "Multiple Access Protocols: Pure ALOHA & Slotted ALOHA",
                        "CSMA (1-persistent, non-persistent, p-persistent) and CSMA/CD",
                        "Ethernet Protocol (IEEE 802.3 frame format, MAC addressing, Standard/Fast/Gigabit Ethernet)",
                    ],
                },
                {
                    "name": "NETWORK LAYER: IP ADDRESSING",
                    "topics": [
                        "Classful IPv4 Addressing (Classes A, B, C, D, E, default masks, special addresses)",
                        "Classless Addressing (CIDR) & Prefix Notation",
                        "Subnetting Examples (FLSM & VLSM, network/broadcast/usable host ranges)",
                    ],
                },
            ],
        },
        {
            "id": "unit-4",
            "number": "Unit IV",
            "title": "Network Layer Routing, IP Headers & NAT",
            "co": ["CO4"],
            "chapters": [7, 8],
            "sections": [
                {
                    "name": "NETWORK LAYER: ROUTING",
                    "topics": [
                        "Shortest Path Algorithm (Dijkstra)",
                        "Distance Vector Routing (Bellman-Ford, Count-to-Infinity, RIP)",
                        "Link State Routing (LSA flooding, SPF tree, OSPF)",
                    ],
                },
                {
                    "name": "NETWORK LAYER: IP HEADER & NAT",
                    "topics": [
                        "IPv4 Header Format (HLEN, Total Length, Identification, Flags, Fragment Offset, TTL, Protocol, Checksum)",
                        "IPv6 Header Format (40-byte fixed header, Next Header, Hop Limit, Flow Label)",
                        "IPv6 Addressing (Hexadecimal colon notation, Zero Compression, Unicast/Multicast/Anycast)",
                        "Network Address Translation (NAT, Static/Dynamic NAT, PAT/NAPT)",
                    ],
                },
            ],
        },
        {
            "id": "unit-5",
            "number": "Unit V",
            "title": "Transport Layer & Congestion Control",
            "co": ["CO5"],
            "chapters": [9],
            "sections": [
                {
                    "name": "TRANSPORT LAYER",
                    "topics": [
                        "Relationship between Transport and Network Layer",
                        "Transport Layer Services (Process-to-process delivery, Port numbers, Multiplexing/Demultiplexing)",
                        "Performance Issues (RTT, Window sizing, Silly Window Syndrome)",
                        "TCP Header Format and 3-Way Handshaking Operation (SYN, SYN+ACK, ACK, FIN)",
                        "UDP Header Format (8-byte header, checksum, stateless applications)",
                    ],
                },
                {
                    "name": "TRANSPORT LAYER: CONGESTION CONTROL",
                    "topics": [
                        "Network-Assisted Congestion Control Algorithms (Choke packets, ECN, Backpressure)",
                        "Open-loop vs Closed-loop & Leaky Bucket / Token Bucket traffic shaping",
                        "TCP Congestion Control (Slow Start, Congestion Avoidance, Fast Retransmit, Fast Recovery, AIMD)",
                    ],
                },
            ],
        },
        {
            "id": "unit-6",
            "number": "Unit VI",
            "title": "Application Layer & Wireless Networks",
            "co": ["CO6"],
            "chapters": [4, 10],
            "sections": [
                {
                    "name": "APPLICATION LAYER",
                    "topics": [
                        "Domain Name System (DNS hierarchy, Iterative vs Recursive queries, Resource Records)",
                        "Electronic Mail (SMTP, POP3, IMAP4, MIME)",
                        "File Transfer Protocol (FTP control port 21 vs data port 20, Active/Passive modes)",
                    ],
                },
                {
                    "name": "WIRELESS NETWORKS",
                    "topics": [
                        "Introduction to Wireless Networks & CSMA/CA (Hidden/Exposed terminal problems)",
                        "IEEE 802.11 Standards: 802.11a, 802.11b, 802.11g, 802.11n (Frequency, Bandwidth, Modulation, Data Rates)",
                        "Bluetooth: Architecture (Piconet, Scatternet) & Protocol Layers (Radio, Baseband, L2CAP, RFCOMM)",
                    ],
                },
            ],
        },
    ],
    "practicals": [
        {
            "id": "lab-1",
            "title": "Network Hardware & Basics of IP Addressing",
            "topics": [
                "Cisco Packet Tracer usage",
                "Working of Hub, Switch, and Router & adding interfaces (ports)",
                "Straight-through vs Crossover cables (T568A/T568B)",
                "IP addressing basics & implementing Bus, Star, Ring, Mesh, Tree, Hybrid topologies",
                "Device configuration using Command Line Interface (CLI)",
            ],
        },
        {
            "id": "lab-2",
            "title": "Network Commands",
            "topics": [
                "DOS & scenario commands: ipconfig, ping, tracert, arp, netstat, nslookup",
                "Cisco Switch CLI commands (show mac-address-table, vlan, interface)",
                "Cisco Router CLI commands (enable, conf t, show ip route, show ip interface brief)",
            ],
        },
        {
            "id": "lab-3",
            "title": "Network Layer Routing Protocols",
            "topics": [
                "Static routing using Classful addressing (ip route)",
                "Dynamic routing using Classful addressing with RIP v1",
                "Static routing using Classless addressing (FLSM and VLSM)",
                "Dynamic routing using Classless addressing with RIP v2 (no auto-summary)",
            ],
        },
        {
            "id": "lab-4",
            "title": "Server Configuration and LAN Setup",
            "topics": [
                "LAN implementation with DHCP server/pool configuration",
                "DNS server configuration (A, CNAME, MX records)",
                "FTP, HTTP, and Email (SMTP/POP3) server configuration",
            ],
        },
        {
            "id": "lab-5",
            "title": "IPv6 Addressing and Routing",
            "topics": [
                "IPv6 address assignment on router interfaces (ipv6 unicast-routing)",
                "IPv6 static routing (ipv6 route)",
                "IPv6 dynamic routing (RIPng / OSPFv3)",
            ],
        },
    ],
}


def clean_text(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


def extract_all():
    with zipfile.ZipFile(EPUB_PATH) as z:
        # 1. Extract Glossary
        glo_soup = BeautifulSoup(
            z.read("OPS/xhtml/glo.xhtml").decode("utf-8", "ignore"), "html.parser"
        )
        glossary_map = {}
        for p in glo_soup.find_all("p", class_="egl_tx"):
            df = p.find("span", class_="egl_df")
            if not df:
                continue
            term = clean_text(df.get_text(" ", strip=True))
            a = df.find("a")
            href = a.get("href", "") if a else ""
            ch_match = re.search(r"ch(\d+)\.xhtml", href)
            chapter_num = int(ch_match.group(1)) if ch_match else None
            full_text = clean_text(p.get_text(" ", strip=True))
            defn = (
                clean_text(full_text[len(term) :])
                if full_text.startswith(term)
                else full_text
            )
            if not term or not defn:
                continue
            key = term.lower()
            existing = glossary_map.get(key)
            if not existing or (existing["chapter"] is None and chapter_num is not None):
                glossary_map[key] = {
                    "term": term,
                    "definition": defn,
                    "chapter": chapter_num,
                    "units": CHAPTER_TO_UNITS.get(chapter_num, []),
                }

        glossary = sorted(glossary_map.values(), key=lambda x: x["term"].lower())

        # 2. Extract Chapters, Sections, Summaries, Key Terms, Questions & Problems
        chapters = []
        textbook_questions = []

        for ch_num in range(1, 14):
            path = f"OPS/xhtml/ch{ch_num:02d}.xhtml"
            soup = BeautifulSoup(z.read(path).decode("utf-8", "ignore"), "html.parser")

            # Chapter title
            title_el = soup.find("p", class_=re.compile(r"chap_title|ch_t"))
            ch_title = clean_text(title_el.get_text(" ", strip=True)) if title_el else f"Chapter {ch_num}"
            if not ch_title or ch_title.lower().startswith("chapter"):
                # try finding heading
                for p in soup.find_all("p", limit=15):
                    t = clean_text(p.get_text(" ", strip=True))
                    if len(t) > 3 and "page" not in t.lower() and not t.isdigit():
                        ch_title = t
                        break

            # Sections (Major headings)
            sections = []
            for p in soup.find_all("p", class_=re.compile(r"^(ha|h1|ch_ha|bch_ha|s_ha)")):
                t = clean_text(p.get_text(" ", strip=True))
                if t and not "PRACTICE SET" in t.upper() and not "END-OF-CHAPTER" in t.upper() and not "END–OF–CHAPTER" in t.upper():
                    sections.append(t)

            # Summary paragraphs
            summary_paras = []
            for p in soup.find_all("p"):
                txt = clean_text(p.get_text(" ", strip=True))
                if re.match(rf"^{ch_num}\.\d+\.\d+\s+Summary$", txt, re.I):
                    sib = p.find_next_sibling()
                    while sib:
                        stxt = clean_text(sib.get_text(" ", strip=True))
                        if "PRACTICE SET" in stxt.upper():
                            break
                        if sib.name == "p" and "page-" not in " ".join(sib.get("class", [])):
                            if stxt and not re.match(r"^Page \d+$", stxt):
                                summary_paras.append(stxt)
                        sib = sib.find_next_sibling()
                    break

            # Key terms
            key_terms = []
            for p in soup.find_all("p", class_="bch_kt"):
                kt = clean_text(p.get_text(" ", strip=True))
                if kt:
                    key_terms.append(kt)

            # Questions and Problems tables
            q_tables = soup.find_all("table", class_="question")
            for t_idx, tbl in enumerate(q_tables):
                kind = "question" if t_idx == 0 else "problem"
                current_item = None
                for tr in tbl.find_all("tr"):
                    tds = tr.find_all("td")
                    if len(tds) < 2:
                        continue
                    q_id = clean_text(tds[0].get_text(" ", strip=True)).rstrip(".")
                    body_td = tds[1]
                    # Extract subparts if ol/ul present
                    subparts = []
                    for li in body_td.find_all("li"):
                        subparts.append(clean_text(li.get_text(" ", strip=True)))
                    body_text = clean_text(body_td.get_text(" ", strip=True))

                    if q_id and re.match(r"^[QP]\d+-\d+", q_id):
                        if current_item:
                            textbook_questions.append(current_item)
                        current_item = {
                            "id": q_id,
                            "chapter": ch_num,
                            "units": CHAPTER_TO_UNITS.get(ch_num, []),
                            "kind": kind,
                            "prompt": body_text,
                            "subparts": subparts,
                        }
                    elif current_item:
                        if subparts:
                            current_item["subparts"].extend(subparts)
                        elif body_text:
                            current_item["subparts"].append(body_text)
                if current_item:
                    textbook_questions.append(current_item)

            chapters.append({
                "chapter": ch_num,
                "title": ch_title,
                "units": CHAPTER_TO_UNITS.get(ch_num, []),
                "sections": sections[:20],
                "summary": summary_paras,
                "keyTerms": key_terms,
            })

    with open(os.path.join(OUT_DIR, "syllabus.json"), "w") as f:
        json.dump(SYLLABUS, f, indent=2)
    with open(os.path.join(OUT_DIR, "glossary.json"), "w") as f:
        json.dump(glossary, f, indent=2)
    with open(os.path.join(OUT_DIR, "chapters.json"), "w") as f:
        json.dump(chapters, f, indent=2)
    with open(os.path.join(OUT_DIR, "textbook_questions.json"), "w") as f:
        json.dump(textbook_questions, f, indent=2)

    print(
        f"Extracted: {len(chapters)} chapters, {len(glossary)} glossary terms, "
        f"{len(textbook_questions)} textbook questions/problems"
    )


if __name__ == "__main__":
    extract_all()
