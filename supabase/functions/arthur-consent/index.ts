// arthur-consent 已於 115/12/03 停用。
// 個資同意書提醒（滿 18 歲重簽、每月未上傳名單）由 arthur-office 負責，而且涵蓋整個團隊。
// 停用前的原始碼在 commit 7d39944。
Deno.serve(() => new Response(JSON.stringify({ retired: true, use: "arthur-office" }), { status: 410, headers: { "Content-Type": "application/json" } }));
