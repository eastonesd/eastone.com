// 客戶專區註冊：不開放公開註冊，改由這裡驗證邀請碼後建立帳號並綁定客戶
// 帳號用手機號碼：手機必須和業務員在客戶資料登記的一致；內部存成 <手機>@phone.eastone.invalid（不會寄任何信）
// 同一支手機已註冊、又拿到同一位客戶的新邀請碼 → 視為重設密碼
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
// 0912-345-678、+886912345678、886912345678 → 0912345678
const normPhone = (s: unknown) => { let d = String(s ?? '').replace(/\D/g, ''); if (d.startsWith('886')) d = '0' + d.slice(3); return d; };
const phoneEmail = (p: string) => `${p}@phone.eastone.invalid`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return out({ error: '不支援的請求' }, 405);
  let body: { code?: string; phone?: string; password?: string };
  try { body = await req.json(); } catch { return out({ error: '資料格式錯誤' }, 400); }
  const code = String(body.code || '').trim().toUpperCase();
  const phone = normPhone(body.phone);
  const password = String(body.password || '');
  if (!/^[A-Z0-9]{6,12}$/.test(code)) return out({ error: '邀請碼格式不正確' }, 400);
  if (!/^09\d{8}$/.test(phone)) return out({ error: '請輸入 09 開頭的 10 碼手機號碼' }, 400);
  if (password.length < 8) return out({ error: '密碼至少 8 碼' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: inv } = await db.from('portal_invites').select('*').eq('code', code).maybeSingle();
  if (!inv) return out({ error: '邀請碼不正確' }, 400);
  if (inv.used_by) return out({ error: '這組邀請碼已經被使用過，請向業務員索取新的' }, 400);
  if (new Date(inv.expires_at) < new Date()) return out({ error: '邀請碼已過期，請向業務員索取新的' }, 400);

  // 手機要和客戶資料上的一致，避免邀請碼被轉給別人使用
  const { data: cl } = await db.from('clients').select('data').eq('owner', inv.owner).eq('id', inv.client_id).maybeSingle();
  const onFile = normPhone(cl?.data?.phone);
  if (!onFile) return out({ error: '業務員還沒登記您的手機號碼，請聯絡您的業務員' }, 400);
  if (onFile !== phone) return out({ error: '手機號碼和業務員登記的不一樣，請確認或聯絡您的業務員' }, 400);

  const email = phoneEmail(phone);
  const take = async (uid: string) => {
    const { data: took } = await db.from('portal_invites').update({ used_by: uid, used_at: new Date().toISOString() }).eq('code', code).is('used_by', null).select('code');
    return !!(took && took.length);
  };

  // 已註冊過：同一位客戶的新邀請碼 → 重設密碼
  const { data: linked } = await db.from('portal_links').select('user_id').eq('email', email).eq('client_id', inv.client_id).eq('owner', inv.owner).maybeSingle();
  if (linked) {
    if (!(await take(linked.user_id))) return out({ error: '這組邀請碼已經被使用過' }, 400);
    const { error } = await db.auth.admin.updateUserById(linked.user_id, { password });
    if (error) return out({ error: '重設密碼失敗：' + error.message }, 400);
    return out({ ok: true, reset: true });
  }

  const { data: created, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { phone } });
  if (error || !created.user) {
    const m = String(error?.message || '');
    if (/already|registered|exists/i.test(m)) return out({ error: '這支手機已經註冊過，請直接登入' }, 400);
    if (/password/i.test(m)) return out({ error: '密碼太簡單，請至少 8 碼並混合英數字' }, 400);
    return out({ error: '註冊失敗：' + m }, 400);
  }
  const uid = created.user.id;
  // 先佔用邀請碼（避免同時兩人使用），失敗就刪掉剛建的帳號
  if (!(await take(uid))) { await db.auth.admin.deleteUser(uid); return out({ error: '這組邀請碼已經被使用過' }, 400); }
  const { error: e2 } = await db.from('portal_links').upsert({ user_id: uid, owner: inv.owner, client_id: inv.client_id, email });
  if (e2) { await db.auth.admin.deleteUser(uid); return out({ error: '綁定失敗，請稍後再試' }, 500); }
  return out({ ok: true });
});
