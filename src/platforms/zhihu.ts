/** Desktop article measurements taken from a live Zhihu article, 2026-10-23.
 * See docs/PLATFORM-PREVIEW-VERIFICATION.md for the source and verification scope.
 */
export const zhihuCSS = `
.obridge-platform-zhihu { font-family:-apple-system,system-ui,"Helvetica Neue","PingFang SC","Microsoft YaHei","Source Han Sans SC","Noto Sans CJK SC","WenQuanYi Micro Hei","MiSans L3","Segoe UI",sans-serif; max-width:654px; font-size:16px; line-height:1.6; color:#191b1f; }
.obridge-platform-zhihu p { margin:1.4em 0; }
.obridge-platform-zhihu h2 { font-size:1.2em; line-height:1.5; font-weight:500; margin:44.8px 0 22.4px; }
.obridge-platform-zhihu h3 { font-size:1.1em; line-height:1.5; font-weight:500; margin:33.6px 0 22.4px; }
.obridge-platform-zhihu > :first-child { margin-top:0; }
.obridge-platform-zhihu strong { font-weight:500; }
.obridge-platform-zhihu blockquote { margin:1.4em 0; padding:0 0 0 16px; border-left:3px solid #c4c7ce; color:#535861; }
.obridge-platform-zhihu blockquote p { color:inherit; }
.obridge-platform-zhihu pre { font-size:12px; line-height:1.6; padding:10.4px; margin:0; border-radius:4px; background:#f8f8fa; }
.obridge-platform-zhihu code { font-family:Menlo,Monaco,Consolas,"Andale Mono","lucida console","Courier New",monospace; font-size:14.4px; line-height:23.04px; background:#f8f8fa; padding:3px 4px; border-radius:3px; }
.obridge-platform-zhihu pre code { font-size:14.4px; line-height:23.04px; padding:0; border-radius:0; background:#f8f8fa; }
.obridge-platform-zhihu ul, .obridge-platform-zhihu ol { margin:22.4px 0; padding:0; width:100%; }
.obridge-platform-zhihu ol { display:table; counter-reset:ol; }
.obridge-platform-zhihu li { display:table; width:100%; margin:0; }
.obridge-platform-zhihu ul > li::before { content:'•  '; display:table-cell; width:16px; white-space:pre; }
.obridge-platform-zhihu ol > li::before { content:counter(ol) '. '; counter-increment:ol; display:table-cell; width:16px; white-space:pre; text-align:right; }
.obridge-platform-zhihu a { color:#09408e; text-decoration:none; border:0; }
.obridge-platform-zhihu figure { margin:1.4em 0; text-align:center; }
.obridge-platform-zhihu figcaption { margin-top:8px; color:#8590a6; font-size:14px; line-height:1.6; }
.obridge-platform-zhihu table { width:100%; table-layout:fixed; font-size:15px; line-height:24px; border:0; border-collapse:collapse; margin:21px 0; }
.obridge-platform-zhihu th, .obridge-platform-zhihu td { font-size:15px; line-height:24px; padding:3px 12px; border:1px solid #c4c7ce; }
.obridge-platform-zhihu th { font-weight:500; background:#ebeced; }
.obridge-platform-zhihu hr { width:240px; max-width:100%; border:0; border-top:1px solid #e4e4e8; margin:64px auto; }
`;
