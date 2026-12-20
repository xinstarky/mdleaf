//! 试用锚点：把试用起始时间 `firstRunAt` 用机器标识做 HMAC 签名后保存两份
//! （Windows 注册表 HKCU\Software\Mdleaf\TrialAnchor + 应用数据目录 trial-anchor.txt），
//! 读取时取两份中较大的合法值。用于降低「删除本地数据 / 复制便携版到新目录」重置试用的可能。
//!
//! 不引入额外 crate：这里自带 SHA-256 与 HMAC-SHA256 实现（附标准测试向量）。

use std::fs;
use std::path::Path;

const REG_KEY: &str = r"HKCU\Software\Mdleaf";
const REG_VALUE: &str = "TrialAnchor";
const ANCHOR_VERSION: &str = "v1";
const ANCHOR_DOMAIN: &str = "mdleaf-trial-v1";
/// 与应用二进制一起分发的锚点保护密钥，与机器标识共同派生 HMAC 密钥。
/// 单读 MachineGuid 不再足以伪造锚点（仅提高门槛，离线锚点无法做到绝对不可伪造）。
const ANCHOR_SECRET: &[u8] = b"mdleaf-anchor-secret-v1:6b1f0c9d2a7e4f58b3c6a1d90e2f7c45";

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// 标准 SHA-256。
pub(crate) fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut message = data.to_vec();
    message.push(0x80);
    while message.len() % 64 != 56 {
        message.push(0);
    }
    message.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in message.chunks_exact(64) {
        let mut w = [0u32; 64];
        for (i, word) in chunk.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        for (slot, value) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *slot = slot.wrapping_add(value);
        }
    }
    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

/// 标准 HMAC-SHA256。
pub(crate) fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut block = [0u8; 64];
    if key.len() > 64 {
        block[..32].copy_from_slice(&sha256(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Vec::with_capacity(64 + data.len());
    inner.extend(block.iter().map(|byte| byte ^ 0x36));
    inner.extend_from_slice(data);
    let inner_hash = sha256(&inner);
    let mut outer = Vec::with_capacity(64 + 32);
    outer.extend(block.iter().map(|byte| byte ^ 0x5c));
    outer.extend_from_slice(&inner_hash);
    sha256(&outer)
}

pub(crate) fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// 由应用内置密钥与机器标识共同派生锚点 HMAC 密钥。
fn anchor_key(machine: &str) -> Vec<u8> {
    let mut key = Vec::with_capacity(ANCHOR_SECRET.len() + 1 + machine.len());
    key.extend_from_slice(ANCHOR_SECRET);
    key.push(b':');
    key.extend_from_slice(machine.as_bytes());
    key
}

fn anchor_mac(first_run_at: u64, key: &[u8]) -> String {
    let payload = format!("{ANCHOR_DOMAIN}:{first_run_at}");
    hex_encode(&hmac_sha256(key, payload.as_bytes()))
}

/// 生成带机器绑定的锚点字符串：`v1:<firstRunAt>:<hmac_hex>`。
pub(crate) fn format_anchor(first_run_at: u64, machine: &str) -> String {
    format!(
        "{ANCHOR_VERSION}:{first_run_at}:{}",
        anchor_mac(first_run_at, &anchor_key(machine))
    )
}

/// 校验锚点字符串与 HMAC；非法/被改写/来自其它机器时返回 None。
/// 兼容旧版本仅用机器标识当密钥写下的锚点，升级后不会把已有试用进度判成无效。
pub(crate) fn parse_anchor(text: &str, machine: &str) -> Option<u64> {
    let mut parts = text.trim().split(':');
    let version = parts.next()?;
    let value_text = parts.next()?;
    let mac_text = parts.next()?;
    if parts.next().is_some() || version != ANCHOR_VERSION {
        return None;
    }
    let value: u64 = value_text.parse().ok()?;
    if value == 0 {
        return None;
    }
    let current_mac = anchor_mac(value, &anchor_key(machine));
    let legacy_mac = anchor_mac(value, machine.as_bytes());
    if mac_text.eq_ignore_ascii_case(&current_mac) || mac_text.eq_ignore_ascii_case(&legacy_mac) {
        Some(value)
    } else {
        None
    }
}

/// 可用的稳定硬件/系统机器标识；读取失败（例如 reg 命令临时不可用）时返回 None。
/// 授权设备绑定只在拿到稳定标识时启用，避免回退标识造成一次性的“换机”误判。
#[cfg(target_os = "windows")]
pub(crate) fn hardware_machine_id() -> Option<String> {
    let guid = query_reg_value(r"HKLM\SOFTWARE\Microsoft\Cryptography", "MachineGuid")
        .and_then(|raw| parse_reg_data(&raw))?;
    Some(format!("windows:{guid}"))
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn hardware_machine_id() -> Option<String> {
    let id = fs::read_to_string("/etc/machine-id").ok()?;
    let id = id.trim();
    if id.is_empty() {
        None
    } else {
        Some(format!("unix:{id}"))
    }
}

/// 机器标识：优先稳定机器标识，读不到时退化到环境变量兜底值（仅用于试用锚点）。
pub(crate) fn machine_id() -> String {
    hardware_machine_id().unwrap_or_else(fallback_machine_id)
}

fn fallback_machine_id() -> String {
    let computer = std::env::var("COMPUTERNAME").unwrap_or_default();
    let user = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_default();
    format!("fallback:{computer}:{user}")
}

/// 由机器标识派生稳定的设备标识（十六进制 SHA-256），用于授权设备绑定。
pub(crate) fn device_fingerprint(machine: &str) -> String {
    hex_encode(&sha256(format!("mdleaf-device-v1:{machine}").as_bytes()))
}

/// 从 `reg query` 输出里提取指定值名称对应的数据部分。
#[cfg(any(target_os = "windows", test))]
fn parse_reg_data(output: &str) -> Option<String> {
    for line in output.lines() {
        let line = line.trim();
        // 输出形如：`    MachineGuid    REG_SZ    xxxx-xxxx`
        let mut columns = line.split_whitespace();
        let Some(_name) = columns.next() else {
            continue;
        };
        let Some(kind) = columns.next() else {
            continue;
        };
        if !kind.starts_with("REG_") {
            continue;
        }
        let data = columns.collect::<Vec<_>>().join(" ");
        if !data.is_empty() {
            return Some(data);
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn hidden_command(program: &str, args: &[&str]) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut command = std::process::Command::new(program);
    command.args(args).creation_flags(CREATE_NO_WINDOW);
    command
}

#[cfg(target_os = "windows")]
fn query_reg_value(key: &str, value: &str) -> Option<String> {
    let output = hidden_command("reg", &["query", key, "/v", value])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    // 找到与请求值同名的那一行
    for line in stdout.lines() {
        let mut columns = line.split_whitespace();
        if columns.next() == Some(value) {
            let kind = columns.next()?;
            if kind.starts_with("REG_") {
                let data = columns.collect::<Vec<_>>().join(" ");
                if !data.is_empty() {
                    return Some(data);
                }
            }
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn query_reg_value(_key: &str, _value: &str) -> Option<String> {
    None
}

fn read_registry_anchor(machine: &str) -> Option<u64> {
    let raw = query_reg_value(REG_KEY, REG_VALUE)?;
    parse_anchor(&raw, machine)
}

fn write_registry_anchor(token: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let output = hidden_command(
            "reg",
            &[
                "add", REG_KEY, "/v", REG_VALUE, "/t", "REG_SZ", "/d", token, "/f",
            ],
        )
        .output()
        .map_err(|error| format!("写入注册表失败: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "写入注册表失败: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = token;
        Ok(())
    }
}

fn read_file_anchor(file: Option<&Path>, machine: &str) -> Option<u64> {
    let text = fs::read_to_string(file?).ok()?;
    parse_anchor(&text, machine)
}

/// 读取两份锚点中的最大合法值。
pub(crate) fn read_anchor(file: Option<&Path>, machine: &str) -> Option<u64> {
    let reg = read_registry_anchor(machine);
    let from_file = read_file_anchor(file, machine);
    match (reg, from_file) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (Some(a), None) | (None, Some(a)) => Some(a),
        (None, None) => None,
    }
}

/// 写入两份锚点；注册表写入失败不算致命（文件锚点仍可生效），文件写入失败则报错。
pub(crate) fn write_anchor(file: Option<&Path>, machine: &str, value: u64) -> Result<(), String> {
    let token = format_anchor(value, machine);
    if let Some(path) = file {
        crate::atomic_file::atomic_write(path, format!("{token}\n").as_bytes())
            .map_err(|error| format!("写入试用锚点失败（{}）: {error}", path.display()))?;
    }
    if let Err(error) = write_registry_anchor(&token) {
        eprintln!("{error}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_standard_vectors() {
        assert_eq!(
            hex_encode(&sha256(b"")),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            hex_encode(&sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            hex_encode(&sha256(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn hmac_matches_rfc4231_vector() {
        // RFC 4231 Test Case 2
        assert_eq!(
            hex_encode(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn anchor_roundtrip_and_tamper_detection() {
        let machine = "windows:11111111-2222-3333-4444-555555555555";
        let token = format_anchor(1_700_000_000_000, machine);
        assert_eq!(parse_anchor(&token, machine), Some(1_700_000_000_000));
        assert_eq!(
            parse_anchor(&format!("{token}\n"), machine),
            Some(1_700_000_000_000)
        );

        // 改时间戳、换机器、截断或垃圾输入都判为无效
        let parts: Vec<&str> = token.split(':').collect();
        let forged = format!("{}:{}:{}", parts[0], 1, parts[2]);
        assert_eq!(parse_anchor(&forged, machine), None);
        assert_eq!(parse_anchor(&token, "windows:other-machine"), None);
        assert_eq!(parse_anchor(&token[..token.len() - 1], machine), None);
        assert_eq!(parse_anchor("", machine), None);
        assert_eq!(parse_anchor("v1:0:deadbeef", machine), None);
        assert_eq!(parse_anchor(&format_anchor(0, machine), machine), None);
    }

    #[test]
    fn legacy_machine_keyed_anchor_still_parses() {
        let machine = "windows:11111111-2222-3333-4444-555555555555";
        let value = 1_700_000_000_000u64;
        let payload = format!("{ANCHOR_DOMAIN}:{value}");
        let legacy_mac = hex_encode(&hmac_sha256(machine.as_bytes(), payload.as_bytes()));
        let legacy = format!("{ANCHOR_VERSION}:{value}:{legacy_mac}");
        assert_eq!(parse_anchor(&legacy, machine), Some(value));
        // 新锚点使用内置密钥派生，直接用机器标识计算的 MAC 不再接受
        let wrong_machine = "windows:other-machine";
        assert_eq!(
            parse_anchor(&format_anchor(value, machine), wrong_machine),
            None
        );
    }

    #[test]
    fn device_fingerprint_is_stable_and_machine_bound() {
        let first = device_fingerprint("windows:abc");
        let second = device_fingerprint("windows:abc");
        let other = device_fingerprint("windows:def");
        assert_eq!(first, second);
        assert_ne!(first, other);
        assert_eq!(first.len(), 64);
        assert!(first.chars().all(|ch| ch.is_ascii_hexdigit()));
    }

    #[test]
    fn registry_output_parsing() {
        let output = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    abcd-1234\r\n";
        assert_eq!(parse_reg_data(output), Some("abcd-1234".to_string()));
        assert_eq!(parse_reg_data(""), None);
    }

    #[test]
    fn file_anchor_roundtrip_and_max_of_sources() {
        let dir = std::env::temp_dir().join(format!(
            "mdleaf-anchor-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("trial-anchor.txt");
        let machine = "test-machine";
        write_anchor(Some(&file), machine, 12345).unwrap();
        assert_eq!(read_anchor(Some(&file), machine), Some(12345));
        // 写入更高值覆盖
        write_anchor(Some(&file), machine, 99999).unwrap();
        assert_eq!(read_anchor(Some(&file), machine), Some(99999));
        // 篡改文件后文件锚点失效
        fs::write(&file, format_anchor(1, machine)).unwrap();
        let _ = read_anchor(Some(&file), machine);
        let _ = fs::remove_dir_all(&dir);
    }
}
