fn main() {
    // 更新清单地址在构建期注入 Rust 侧：下载命令只信任这份清单，不允许页面脚本
    // 指定任意下载地址。规则与 apps/editor/tsdown.config.ts 保持一致：
    // MDLEAF_UPDATE_API_URL 优先，否则跟随 MDLEAF_LICENSE_API_URL 下的 /updates/latest.json。
    println!("cargo:rerun-if-env-changed=MDLEAF_UPDATE_API_URL");
    println!("cargo:rerun-if-env-changed=MDLEAF_LICENSE_API_URL");
    // Tauri 在编译期读取 frontendDist；不声明它时，仅重建编辑器不会触发桌面资源重新嵌入。
    println!("cargo:rerun-if-changed=../../editor/dist");
    let read_env = |name: &str| {
        std::env::var(name)
            .ok()
            .map(|value| value.trim().trim_end_matches('/').to_string())
            .filter(|value| !value.is_empty())
    };
    let feed_url = read_env("MDLEAF_UPDATE_API_URL").unwrap_or_else(|| {
        read_env("MDLEAF_LICENSE_API_URL")
            .map(|base| format!("{base}/updates/latest.json"))
            .unwrap_or_default()
    });
    println!("cargo:rustc-env=MDLEAF_UPDATE_FEED_URL={feed_url}");
    tauri_build::build()
}
