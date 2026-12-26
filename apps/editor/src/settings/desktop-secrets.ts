/**
 * 旧版桌面端把 DPAPI 密文放在该 localStorage 键中。
 * 当前版本启动时会把它导入 Rust 密钥库并删除，不再直接向渲染进程解密。
 */
export const SECRET_SETTINGS_KEY = 'mdleaf.secret.translateApiKey';
