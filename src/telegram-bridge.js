const axios = require('axios');
const { getFinanceSnapshot, saveFinanceSnapshot } = require('./database');
const { formatDateTime } = require('./config');
const { getGlossaryText, buildAiSummaryPrompt } = require('./intel-interpreter');
const { getLang, getUserLang, setUserLang } = require('./i18n');
const ai = require('./ai');

const tgHttp = axios.create({ timeout: 10000 });

function getTelegramConfig(slotGroup = 'default') {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const baseChatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  const chatMap = {
    finance: process.env.TG_CHAT_FINANCE,
    macro: process.env.TG_CHAT_MACRO,
    intel: process.env.TG_CHAT_INTEL,
    intel_strategic: process.env.TG_CHAT_INTEL_STRATEGIC || process.env.TG_CHAT_INTEL,
    intel_geo: process.env.TG_CHAT_INTEL_GEO || process.env.TG_CHAT_INTEL,
    alerts: process.env.TG_CHAT_ALERTS,
    osint_feed: process.env.TG_CHAT_OSINT,
    bot_status: process.env.TG_CHAT_STATUS,
    briefing: process.env.TG_CHAT_BRIEFING,
  };
  const topicMap = {
    finance: process.env.TG_TOPIC_FINANCE,
    macro: process.env.TG_TOPIC_MACRO,
    intel: process.env.TG_TOPIC_INTEL,
    intel_strategic: process.env.TG_TOPIC_INTEL_STRATEGIC || process.env.TG_TOPIC_INTEL,
    intel_geo: process.env.TG_TOPIC_INTEL_GEO || process.env.TG_TOPIC_INTEL,
    alerts: process.env.TG_TOPIC_ALERTS,
    osint_feed: process.env.TG_TOPIC_OSINT,
    bot_status: process.env.TG_TOPIC_STATUS || '',
    briefing: process.env.TG_TOPIC_BRIEFING || '95',
  };
  const chatId = (chatMap[slotGroup] || baseChatId || '').trim();
  const rawTopic = (topicMap[slotGroup] || '').trim();
  const threadId = rawTopic && /^\d+$/.test(rawTopic) ? Number(rawTopic) : null;
  return { token, chatId, threadId };
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function discordToTelegramHtml(text) {
  const links = [];
  let s = String(text || '').replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    const idx = links.length;
    links.push(`<a href="${url.replace(/"/g, '&quot;')}">${escapeHtml(label)}</a>`);
    return `\u0000LINK${idx}\u0000`;
  });

  s = s.replace(/<#\d+>/g, '').replace(/<t:(\d+):R>/g, (_, ts) => formatDateTime(Number(ts) * 1000));
  s = escapeHtml(s);

  s = s
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/(^|\s)\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/^###\s+(.+)$/gm, '<b>$1</b>')
    .replace(/^&gt;\s?/gm, '  ')
    .replace(/────────────────────────/g, '──────────');

  s = s.replace(/\u0000LINK(\d+)\u0000/g, (_, idx) => links[Number(idx)] || '');
  if (s.length > 4050) s = s.slice(0, 4040) + '\n...';
  return s;
}

async function callTelegram(token, method, payload) {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const res = await tgHttp.post(url, payload);
  return res.data?.result;
}

async function upsertTelegramSlot(slotKey, htmlText, slotGroup = null, aiScope = null, withButtons = true) {
  const group = slotGroup || slotKey.split(':')[0];
  const { token, chatId, threadId } = getTelegramConfig(group);
  if (!token || !chatId) return null;

  const snapKey = `tg:${slotKey}:${chatId}:${threadId || 0}`;
  const saved = await getFinanceSnapshot(snapKey).catch(() => null);
  const scope = aiScope || group;
  const lang = getLang();
  const replyMarkup = withButtons ? {
    inline_keyboard: [[
      { text: lang === 'en' ? '📖 Glossary' : '📖 Từ điển nhanh', callback_data: 'tg_glossary' },
      { text: lang === 'en' ? '🤖 AI Summary' : '🤖 AI Tóm tắt tác động', callback_data: `tg_ai:${scope}` },
      { text: lang === 'en' ? '🌐 Tiếng Việt' : '🌐 English', callback_data: `tg_lang:${scope}` },
    ]],
  } : (slotGroup === 'bot_status' ? {
    inline_keyboard: [[
      { text: lang === 'en' ? '🌐 Ngôn ngữ: English → Tiếng Việt' : '🌐 Language: Tiếng Việt → English', callback_data: 'tg_lang:bot_status' },
    ]],
  } : undefined);
  const body = {
    chat_id: chatId,
    text: htmlText,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };
  if (threadId) body.message_thread_id = threadId;

  if (saved?.messageId) {
    try {
      return await callTelegram(token, 'editMessageText', {
        chat_id: chatId,
        message_id: saved.messageId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
    } catch (e) {
      const desc = String(e.response?.data?.description || e.message || '');
      if (desc.includes('message is not modified')) return null;
      console.error(`[Telegram] editMessageText fallback (${slotKey}):`, desc);
    }
  }

  const sent = await callTelegram(token, 'sendMessage', body);
  if (sent?.message_id) {
    await saveFinanceSnapshot(snapKey, { messageId: sent.message_id }).catch(() => {});
  }
  return sent;
}

async function sendTelegramAlerts(alerts) {
  const { token, chatId, threadId } = getTelegramConfig('alerts');
  if (!token || !chatId || !Array.isArray(alerts) || alerts.length === 0) return;

  for (const a of alerts) {
    if (!a?.key || !a?.text) continue;
    const eventId = a.eventId || a.key;
    const snapKey = `tg:alert_evt:${eventId}:${chatId}:${threadId || 0}`;
    const saved = await getFinanceSnapshot(snapKey).catch(() => null);
    if (saved?.key === a.key) continue;

    const sevTitle = (a.severity || 2) >= 3 ? '🚨 <b>CẢNH BÁO CRITICAL</b>' : (a.severity === 2 ? '⚠️ <b>CẢNH BÁO WARNING</b>' : 'ℹ️ <b>CẬP NHẬT</b>');
    const parts = [
      `${sevTitle} (${formatDateTime()})`,
      discordToTelegramHtml(a.text),
    ];
    if (a.aiSummary) parts.push(`🤖 <b>AI Tóm tắt bối cảnh:</b>\n${discordToTelegramHtml(a.aiSummary)}`);
    if (a.mapUrl) parts.push(`🗺️ <a href="${a.mapUrl.replace(/"/g, '&quot;')}">Xem bản đồ tĩnh vị trí</a>`);
    const html = parts.join('\n\n').slice(0, 4050);

    let messageId = saved?.messageId || null;
    let edited = false;
    if (messageId) {
      try {
        await callTelegram(token, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: html,
          parse_mode: 'HTML',
          disable_web_page_preview: !a.mapUrl,
        });
        edited = true;
      } catch (e) {
        const desc = String(e.response?.data?.description || e.message || '');
        if (desc.includes('message is not modified')) edited = true;
      }
    }

    if (!edited) {
      const payload = {
        chat_id: chatId,
        text: html,
        parse_mode: 'HTML',
        disable_web_page_preview: !a.mapUrl,
      };
      if (threadId) payload.message_thread_id = threadId;
      const sent = await callTelegram(token, 'sendMessage', payload).catch(() => null);
      messageId = sent?.message_id || messageId;
    }

    await saveFinanceSnapshot(snapKey, { key: a.key, messageId }).catch(() => {});
  }
}

async function syncEmbedsToTelegram(slotKey, embeds) {
  if (!Array.isArray(embeds) || embeds.length === 0) return;
  const intelGroups = ['intel_strategic', 'intel_geo', 'intel'];
  const intelScopes = ['strategic', 'geo', 'summary'];
  for (let i = 0; i < embeds.length; i++) {
    const e = embeds[i]?.data || embeds[i];
    if (!e) continue;
    const title = e.title ? `<b>${escapeHtml(e.title)}</b>\n\n` : '';
    const footer = e.footer?.text ? `\n\n<i>${escapeHtml(e.footer.text)}</i>` : '';
    const html = `${title}${discordToTelegramHtml(e.description || '')}${footer}`;
    const targetGroup = (slotKey === 'intel' && embeds.length === 3) ? intelGroups[i] : slotKey;
    const aiScope = (slotKey === 'intel' && embeds.length === 3) ? intelScopes[i] : slotKey;
    await upsertTelegramSlot(`${slotKey}:${i}`, html, targetGroup, aiScope).catch(err => {
      console.error(`Telegram ${slotKey}:${i} error:`, err.response?.data?.description || err.message);
    });
  }
}

async function syncFinanceToTelegram(content) {
  if (!content) return;
  const html = `💰 <b>TÀI CHÍNH (#financial)</b>\n\n${discordToTelegramHtml(content)}`;
  await upsertTelegramSlot('finance', html, 'finance', 'finance').catch(err => {
    console.error('Telegram finance error:', err.response?.data?.description || err.message);
  });
}

async function syncStatusToTelegram(statusEmbed) {
  if (!statusEmbed) return;
  const e = statusEmbed?.data || statusEmbed;
  const title = e.title ? `<b>${escapeHtml(e.title)}</b>\n\n` : '';
  const footer = e.footer?.text ? `\n\n<i>${escapeHtml(e.footer.text)}</i>` : '';
  const html = `${title}${discordToTelegramHtml(e.description || '')}${footer}`;
  await upsertTelegramSlot('bot_status', html, 'bot_status', 'summary', false).catch(err => {
    console.error('Telegram bot_status error:', err.response?.data?.description || err.message);
  });
}

async function syncWeeklyStatsToTelegram(statsEmbed) {
  if (!statsEmbed) return;
  const e = statsEmbed?.data || statsEmbed;
  const title = e.title ? `<b>${escapeHtml(e.title)}</b>\n\n` : '';
  const footer = e.footer?.text ? `\n\n<i>${escapeHtml(e.footer.text)}</i>` : '';
  const html = `${title}${discordToTelegramHtml(e.description || '')}${footer}`;
  await upsertTelegramSlot('weekly_stats', html, 'bot_status', 'summary', false).catch(err => {
    console.error('Telegram weekly_stats error:', err.response?.data?.description || err.message);
  });
}

async function syncBriefingToTelegram(slotKey, title, markdownBody, upsert = true) {
  const { token, chatId, threadId } = getTelegramConfig('briefing');
  if (!token || !chatId) return null;
  const html = `<b>${escapeHtml(title)}</b>\n\n${discordToTelegramHtml(markdownBody)}`.slice(0, 4050);
  if (upsert) {
    return upsertTelegramSlot(slotKey, html, 'briefing', 'summary', false).catch(err => {
      console.error('Telegram briefing error:', err.response?.data?.description || err.message);
    });
  }
  const payload = {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (threadId) payload.message_thread_id = threadId;
  return callTelegram(token, 'sendMessage', payload).catch(err => {
    console.error('Telegram briefing send error:', err.response?.data?.description || err.message);
  });
}

function startTelegramCallbackListener(dataStore) {
  const { token } = getTelegramConfig();
  if (!token) return () => {};
  let stopped = false;
  let offset = 0;

  const sendReply = async (chatId, threadId, slotKey, htmlText, plainFallback) => {
    try {
      const groupMap = { strategic: 'intel_strategic', geo: 'intel_geo', summary: 'intel' };
      const group = groupMap[slotKey] || slotKey;
      await upsertTelegramSlot(`reply:${slotKey}`, htmlText, group, slotKey, false);
    } catch (err) {
      console.error('[Telegram] Reply HTML failed:', err.response?.data || err.message);
      const base = { chat_id: chatId, disable_web_page_preview: true, text: String(plainFallback || htmlText).slice(0, 4050) };
      if (threadId) base.message_thread_id = threadId;
      await callTelegram(token, 'sendMessage', base).catch(() => {});
    }
  };

  console.log('[Telegram] Callback & Chat AI listener started.');
  const chatTopicId = Number(process.env.TG_TOPIC_CHAT || 73);
  callTelegram(token, 'setMyCommands', {
    commands: [
      { command: 'ask', description: 'Hỏi đáp AI / Ask AI with live data' },
      { command: 'lang', description: 'Đổi ngôn ngữ / Switch language (vi | en)' },
    ],
  }).catch(() => {});

  const poll = async () => {
    while (!stopped) {
      try {
        const res = await tgHttp.get(`https://api.telegram.org/bot${token}/getUpdates`, {
          params: { offset, timeout: 25, allowed_updates: JSON.stringify(['callback_query', 'message']) },
          timeout: 32000,
        });
        const updates = Array.isArray(res.data?.result) ? res.data.result : [];
        for (const upd of updates) {
          offset = Math.max(offset, upd.update_id + 1);

          const msgIn = upd.message;
          if (msgIn?.text && !msgIn.from?.is_bot) {
            const mChatId = msgIn.chat.id;
            const mThreadId = msgIn.message_thread_id;
            const rawText = String(msgIn.text).trim();
            const langMatch = rawText.match(/^\/lang(?:@\w+)?(?:\s+(vi|en))?$/i);
            if (langMatch) {
              const uid = `tg:${msgIn.from?.id || mChatId}`;
              const cur = await getUserLang(uid);
              const targetLang = langMatch[1] ? langMatch[1].toLowerCase() : (cur === 'en' ? 'vi' : 'en');
              const next = await setUserLang(uid, targetLang);
              const replyTxt = next === 'en'
                ? '🌐 Your personal language is now <b>English (en)</b> (AI replies & glossary will use English).'
                : '🌐 Ngôn ngữ riêng của bạn đã chuyển sang <b>Tiếng Việt (vi)</b> (trả lời AI & từ điển sẽ dùng Tiếng Việt).';
              await callTelegram(token, 'sendMessage', {
                chat_id: mChatId,
                ...(mThreadId ? { message_thread_id: mThreadId } : {}),
                text: replyTxt,
                parse_mode: 'HTML',
              }).catch(() => {});
              continue;
            }
            const isAskCmd = /^\/ask(@\w+)?\s+/i.test(rawText);
            const isChatTopic = chatTopicId && Number(mThreadId) === chatTopicId;
            if ((isChatTopic && !rawText.startsWith('/')) || isAskCmd) {
              const question = isAskCmd ? rawText.replace(/^\/ask(@\w+)?\s+/i, '').trim() : rawText;
              if (!question) continue;
              const uid = `tg:${msgIn.from?.id || mChatId}`;
              const lang = await getUserLang(uid);
              if (!process.env.GEMINI_API_KEY) {
                await callTelegram(token, 'sendMessage', {
                  chat_id: mChatId,
                  ...(mThreadId ? { message_thread_id: mThreadId } : {}),
                  text: '🤖 Chưa cấu hình GEMINI_API_KEY.',
                }).catch(() => {});
                continue;
              }
              try {
                const snap = JSON.stringify(dataStore.getSnapshotSummary()).slice(0, 2500);
                const sysInst = lang === 'en'
                  ? `You are HUMANITY-WATCH AI assistant. Answer concisely in English using live snapshot context when relevant:\n${snap}`
                  : `Bạn là trợ lý AI của HUMANITY-WATCH. Trả lời súc tích bằng tiếng Việt, tham chiếu dữ liệu live sau nếu liên quan:\n${snap}`;
                const aiText = await ai.askAI(`tg:${msgIn.from?.id || mChatId}`, question, { systemInstruction: sysInst });
                const base = { chat_id: mChatId, disable_web_page_preview: true };
                if (mThreadId) base.message_thread_id = mThreadId;
                try {
                  await callTelegram(token, 'sendMessage', { ...base, text: discordToTelegramHtml(aiText), parse_mode: 'HTML' });
                } catch (_) {
                  await callTelegram(token, 'sendMessage', { ...base, text: String(aiText).slice(0, 4050) }).catch(() => {});
                }
              } catch (aiErr) {
                console.error('[Telegram] Chat AI error:', aiErr.message);
              }
              continue;
            }
          }

          const cq = upd.callback_query;
          if (!cq?.data || !cq?.message?.chat?.id) continue;

          const chatId = cq.message.chat.id;
          const threadId = cq.message.message_thread_id;
          const userId = `tg:${cq.from?.id || chatId}`;
          console.log(`[Telegram] Callback: ${cq.data} (chat=${chatId}, thread=${threadId || 0})`);

          if (cq.data === 'tg_glossary') {
            await callTelegram(token, 'answerCallbackQuery', { callback_query_id: cq.id }).catch(() => {});
            const gText = getGlossaryText(await getUserLang(userId));
            await sendReply(chatId, threadId, `glossary:${threadId || 0}`, discordToTelegramHtml(gText), gText);
          } else if (cq.data.startsWith('tg_lang:')) {
            const scope = cq.data.split(':')[1] || 'summary';
            const cur = await getUserLang(userId);
            const next = await setUserLang(userId, cur === 'en' ? 'vi' : 'en');
            await callTelegram(token, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: next === 'en' ? '🌐 Your language: English (en)' : '🌐 Ngôn ngữ riêng: Tiếng Việt (vi)',
            }).catch(() => {});
            const msgTxt = next === 'en'
              ? '🌐 Your personal language is now <b>English (en)</b>. Your AI summaries & glossary will use English.'
              : '🌐 Ngôn ngữ riêng của bạn đã chuyển sang <b>Tiếng Việt (vi)</b>. Tóm tắt AI & từ điển của bạn sẽ dùng Tiếng Việt.';
            await sendReply(chatId, threadId, `lang:${scope}`, msgTxt, msgTxt.replace(/<[^>]+>/g, ''));
          } else if (cq.data.startsWith('tg_ai:')) {
            const scope = cq.data.split(':')[1] || 'summary';
            const lang = await getUserLang(userId);
            await callTelegram(token, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: lang === 'en' ? '🤖 Analyzing data...' : '🤖 Đang phân tích dữ liệu...',
            }).catch(() => {});

            if (!process.env.GEMINI_API_KEY) {
              await sendReply(chatId, threadId, scope, '🤖 Chưa cấu hình <code>GEMINI_API_KEY</code>.', 'GEMINI_API_KEY not configured.');
              continue;
            }
            try {
              const prompt = buildAiSummaryPrompt(scope, dataStore.getSnapshotSummary(), lang);
              const sysInst = lang === 'en'
                ? 'You are a macroeconomics & OSINT analyst for HUMANITY-WATCH. Reply concisely and objectively in English.'
                : 'Bạn là chuyên gia phân tích tài chính vĩ mô & OSINT của HUMANITY-WATCH. Trả lời tiếng Việt súc tích, khách quan, dễ hiểu.';
              const aiText = await ai.askAI(userId, prompt, { systemInstruction: sysInst });
              const header = lang === 'en' ? `🤖 <b>AI IMPACT SUMMARY (${escapeHtml(scope)})</b>` : `🤖 <b>AI TÓM TẮT TÁC ĐỘNG (${escapeHtml(scope)})</b>`;
              const replyHtml = `${header}\n\n${discordToTelegramHtml(aiText)}`;
              await sendReply(chatId, threadId, scope, replyHtml, `${header.replace(/<[^>]+>/g, '')}\n\n${aiText}`);
            } catch (aiErr) {
              console.error('[Telegram] AI error:', aiErr.message);
              await sendReply(chatId, threadId, scope, `❌ AI Error: ${escapeHtml(aiErr.message)}`, `AI Error: ${aiErr.message}`);
            }
          }
        }
      } catch (e) {
        if (!stopped) {
          console.error('[Telegram] Poll error:', e.response?.data?.description || e.message);
          await new Promise(r => setTimeout(r, 4000));
        }
      }
    }
  };

  poll();
  return () => { stopped = true; };
}

module.exports = {
  getTelegramConfig,
  discordToTelegramHtml,
  upsertTelegramSlot,
  sendTelegramAlerts,
  syncEmbedsToTelegram,
  syncFinanceToTelegram,
  syncStatusToTelegram,
  syncWeeklyStatsToTelegram,
  syncBriefingToTelegram,
  startTelegramCallbackListener,
};
