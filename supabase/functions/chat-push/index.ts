import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { evaluateDailyReminder, isReminderDue } from "./reminders.ts";
import { generateVapidKeys, sendWebPush } from "./webPush.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json"
    }
  });
}

async function getOrCreateVapidConfig(serviceClient: ReturnType<typeof createClient>) {
  const envPublic = Deno.env.get("VAPID_PUBLIC_KEY");
  const envPrivate = Deno.env.get("VAPID_PRIVATE_JWK");
  const envSubject = Deno.env.get("VAPID_SUBJECT") || "mailto:challenge@2027calisthenics.app";

  if (envPublic && envPrivate) {
    return {
      publicKey: envPublic,
      privateJwk: JSON.parse(envPrivate),
      subject: envSubject
    };
  }

  const { data: existing, error: readErr } = await serviceClient.rpc("service_get_vapid_config");
  if (!readErr && existing && existing.public_key && existing.private_jwk) {
    return {
      publicKey: existing.public_key as string,
      privateJwk: existing.private_jwk as JsonWebKey,
      subject: (existing.subject as string) || envSubject
    };
  }

  const generated = await generateVapidKeys();
  const { data: saved, error: saveErr } = await serviceClient.rpc("service_init_vapid_config", {
    p_public_key: generated.publicKey,
    p_private_jwk: generated.privateJwk,
    p_subject: envSubject
  });
  if (saveErr || !saved) {
    throw new Error(`Failed to persist VAPID config: ${saveErr?.message || "unknown"}`);
  }

  return {
    publicKey: saved.public_key as string,
    privateJwk: saved.private_jwk as JsonWebKey,
    subject: (saved.subject as string) || envSubject
  };
}

function buildSnippet(msg: {
  message_type: string;
  body: string | null;
  attachment_path: string | null;
  metadata: Record<string, unknown> | null;
}): string {
  const cleanBody = String(msg.body || "").trim().replace(/\s+/g, " ");
  if (cleanBody) return cleanBody.length > 120 ? `${cleanBody.slice(0, 117)}...` : cleanBody;
  if (msg.attachment_path) return "Shared a photo";
  if (msg.message_type === "workout_share") {
    const meta = msg.metadata || {};
    return `Shared ${meta.exercise_label || "a workout"}`;
  }
  if (msg.message_type === "achievement_share") {
    const meta = msg.metadata || {};
    return `Unlocked ${meta.title || "an achievement"}`;
  }
  return "Sent a message";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration missing" }, 500);
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false }
    });

    const payload = req.method === "GET" ? { action: "public-key" } : await req.json().catch(() => ({}));
    const action = payload?.action || "public-key";

    // -------------------------------------------------------------------------
    // Cron-triggered path: daily challenge reminders (verified via x-cron-secret)
    // -------------------------------------------------------------------------
    if (action === "daily-reminders") {
      const cronSecret = req.headers.get("x-cron-secret") || "";
      const { data: validSecret, error: secErr } = await serviceClient.rpc("service_verify_cron_secret", {
        p_secret: cronSecret
      });
      if (secErr || validSecret !== true) {
        return jsonResponse({ error: "Unauthorized cron trigger" }, 401);
      }

      const now = new Date();
      const { data: profiles, error: profErr } = await serviceClient
        .from("profiles")
        .select("id, display_name, strength_days, daily_reminder_time, timezone, last_reminder_sent_date")
        .eq("daily_reminder_enabled", true);
      if (profErr) throw profErr;

      const dueItems = [];
      for (const p of profiles || []) {
        const check = isReminderDue({
          nowDate: now,
          timeZone: p.timezone || "UTC",
          reminderTime: p.daily_reminder_time || "18:00",
          lastSentDate: p.last_reminder_sent_date || null,
          windowMinutes: 60
        });
        if (check.due) {
          dueItems.push({ profile: p, localDate: check.localDate, isoWeekday: check.isoWeekday });
        }
      }

      if (dueItems.length === 0) {
        return jsonResponse({ checked: (profiles || []).length, due: 0, sent: 0, skippedLogged: 0, failed: 0, pruned: 0 });
      }

      const dueIds = dueItems.map((d) => d.profile.id);
      const localDates = [...new Set(dueItems.map((d) => d.localDate))];

      const [subsRes, logsRes] = await Promise.all([
        serviceClient
          .from("push_subscriptions")
          .select("id, user_id, endpoint, p256dh, auth")
          .in("user_id", dueIds),
        serviceClient
          .from("workout_logs")
          .select("user_id, log_date, exercise_key, status")
          .in("user_id", dueIds)
          .in("log_date", localDates)
      ]);
      if (subsRes.error) throw subsRes.error;
      if (logsRes.error) throw logsRes.error;

      const subsByUser = new Map<string, typeof subsRes.data>();
      for (const s of subsRes.data || []) {
        if (!subsByUser.has(s.user_id)) subsByUser.set(s.user_id, []);
        subsByUser.get(s.user_id)!.push(s);
      }

      const logsByUserDate = new Map<string, typeof logsRes.data>();
      for (const l of logsRes.data || []) {
        const k = `${l.user_id}:${l.log_date}`;
        if (!logsByUserDate.has(k)) logsByUserDate.set(k, []);
        logsByUserDate.get(k)!.push(l);
      }

      const vapid = await getOrCreateVapidConfig(serviceClient);
      let sent = 0;
      let failed = 0;
      let skippedLogged = 0;
      const expiredIds: string[] = [];

      for (const item of dueItems) {
        const userSubs = subsByUser.get(item.profile.id) || [];
        if (userSubs.length === 0) continue;

        const todayLogs = logsByUserDate.get(`${item.profile.id}:${item.localDate}`) || [];
        const reminderPayload = evaluateDailyReminder({
          profile: item.profile,
          todayLogs,
          localDate: item.localDate,
          isoWeekday: item.isoWeekday
        });

        if (!reminderPayload) {
          skippedLogged++;
          await serviceClient
            .from("profiles")
            .update({ last_reminder_sent_date: item.localDate })
            .eq("id", item.profile.id);
          continue;
        }

        const results = await Promise.allSettled(
          userSubs.map(async (sub) => {
            const res = await sendWebPush({ subscription: sub, vapid, payload: reminderPayload });
            return { subId: sub.id, ...res };
          })
        );

        let userOk = 0;
        let userNonExpiredFail = 0;
        for (const r of results) {
          if (r.status === "fulfilled") {
            if (r.value.ok) {
              sent++;
              userOk++;
            } else {
              failed++;
              if (r.value.expired) expiredIds.push(r.value.subId);
              else userNonExpiredFail++;
            }
          } else {
            failed++;
            userNonExpiredFail++;
          }
        }

        if (userOk > 0 || userNonExpiredFail === 0) {
          await serviceClient
            .from("profiles")
            .update({ last_reminder_sent_date: item.localDate })
            .eq("id", item.profile.id);
        }
      }

      if (expiredIds.length > 0) {
        await serviceClient.from("push_subscriptions").delete().in("id", expiredIds);
      }

      return jsonResponse({
        checked: (profiles || []).length,
        due: dueItems.length,
        sent,
        skippedLogged,
        failed,
        pruned: expiredIds.length
      });
    }

    // -------------------------------------------------------------------------
    // Authenticated user paths: verify Bearer JWT strictly inside the function
    // -------------------------------------------------------------------------
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Missing authorization token" }, 401);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } }
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return jsonResponse({ error: "Invalid or expired session" }, 401);
    }
    const caller = userData.user;

    if (action === "public-key") {
      const vapid = await getOrCreateVapidConfig(serviceClient);
      return jsonResponse({ publicKey: vapid.publicKey });
    }

    if (action === "test-reminder") {
      const { data: subs, error: subsErr } = await serviceClient
        .from("push_subscriptions")
        .select("id, user_id, endpoint, p256dh, auth")
        .eq("user_id", caller.id);
      if (subsErr) throw subsErr;
      if (!subs || subs.length === 0) {
        return jsonResponse({ error: "Enable push notifications on this device first." }, 400);
      }

      const vapid = await getOrCreateVapidConfig(serviceClient);
      const results = await Promise.allSettled(
        subs.map(async (sub) => {
          const res = await sendWebPush({
            subscription: sub,
            vapid,
            payload: {
              title: "Daily reminder test 🔔",
              body: "Notifications are working! Your daily challenge reminders will look like this.",
              url: "./#workout",
              tag: "daily-reminder-test"
            }
          });
          return { subId: sub.id, ...res };
        })
      );

      let sent = 0;
      let failed = 0;
      const expiredIds: string[] = [];
      for (const r of results) {
        if (r.status === "fulfilled") {
          if (r.value.ok) sent++;
          else {
            failed++;
            if (r.value.expired) expiredIds.push(r.value.subId);
          }
        } else {
          failed++;
        }
      }
      if (expiredIds.length > 0) {
        await serviceClient.from("push_subscriptions").delete().in("id", expiredIds);
      }
      return jsonResponse({ sent, failed, pruned: expiredIds.length });
    }

    if (action === "notify") {
      const messageId = String(payload?.messageId || "").trim();
      if (!messageId) {
        return jsonResponse({ error: "messageId is required" }, 400);
      }

      const { data: msg, error: msgErr } = await serviceClient
        .from("chat_messages")
        .select("id, group_id, user_id, message_type, body, reply_to_id, mentioned_user_ids, attachment_path, metadata, deleted_at")
        .eq("id", messageId)
        .maybeSingle();

      if (msgErr || !msg) {
        return jsonResponse({ error: "Message not found" }, 404);
      }
      if (msg.user_id !== caller.id) {
        return jsonResponse({ error: "Forbidden" }, 403);
      }
      if (msg.deleted_at || msg.message_type === "system_milestone") {
        return jsonResponse({ sent: 0, failed: 0, pruned: 0, skipped: true });
      }

      const { data: authorProfile } = await serviceClient
        .from("profiles")
        .select("display_name")
        .eq("id", msg.user_id)
        .maybeSingle();
      const authorName = authorProfile?.display_name || "Someone";

      let replyToUserId: string | null = null;
      if (msg.reply_to_id) {
        const { data: replyRow } = await serviceClient
          .from("chat_messages")
          .select("user_id")
          .eq("id", msg.reply_to_id)
          .maybeSingle();
        replyToUserId = replyRow?.user_id || null;
      }

      const { data: members, error: memErr } = await serviceClient
        .from("group_members")
        .select("user_id, profiles(id, chat_push_mode)")
        .eq("group_id", msg.group_id)
        .neq("user_id", msg.user_id);

      if (memErr) throw memErr;

      const mentionedSet = new Set<string>(Array.isArray(msg.mentioned_user_ids) ? msg.mentioned_user_ids : []);
      const recipientReason = new Map<string, "reply" | "mention" | "all">();

      for (const m of members || []) {
        const prof = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
        const mode = prof?.chat_push_mode || "mentions";
        if (mode === "off") continue;

        const isReply = replyToUserId === m.user_id;
        const isMention = mentionedSet.has(m.user_id);

        if (isReply) {
          recipientReason.set(m.user_id, "reply");
        } else if (isMention) {
          recipientReason.set(m.user_id, "mention");
        } else if (mode === "all") {
          recipientReason.set(m.user_id, "all");
        }
      }

      const recipientIds = [...recipientReason.keys()];
      if (recipientIds.length === 0) {
        return jsonResponse({ sent: 0, failed: 0, pruned: 0 });
      }

      const { data: subs, error: subsErr } = await serviceClient
        .from("push_subscriptions")
        .select("id, user_id, endpoint, p256dh, auth")
        .eq("group_id", msg.group_id)
        .in("user_id", recipientIds);

      if (subsErr) throw subsErr;
      if (!subs || subs.length === 0) {
        return jsonResponse({ sent: 0, failed: 0, pruned: 0 });
      }

      const vapid = await getOrCreateVapidConfig(serviceClient);
      const snippet = buildSnippet(msg);

      const results = await Promise.allSettled(
        subs.map(async (sub) => {
          const reason = recipientReason.get(sub.user_id) || "all";
          const title =
            reason === "reply"
              ? `${authorName} replied to you`
              : reason === "mention"
                ? `${authorName} mentioned you`
                : `${authorName} · 2027 Challenge`;

          const res = await sendWebPush({
            subscription: sub,
            vapid,
            payload: {
              title,
              body: snippet,
              url: "./#chat",
              messageId: msg.id,
              tag: `chat-group-${msg.group_id}`
            }
          });
          return { subId: sub.id, ...res };
        })
      );

      let sent = 0;
      let failed = 0;
      const expiredIds: string[] = [];

      for (const r of results) {
        if (r.status === "fulfilled") {
          if (r.value.ok) sent++;
          else {
            failed++;
            if (r.value.expired) expiredIds.push(r.value.subId);
          }
        } else {
          failed++;
        }
      }

      if (expiredIds.length > 0) {
        await serviceClient.from("push_subscriptions").delete().in("id", expiredIds);
      }

      return jsonResponse({ sent, failed, pruned: expiredIds.length });
    }

    return jsonResponse({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    console.error("chat-push error:", err);
    return jsonResponse({ error: (err as Error)?.message || "Internal error" }, 500);
  }
});
