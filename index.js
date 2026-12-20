process.env.TZ = process.env.BOT_TIMEZONE || 'Asia/Ho_Chi_Minh';

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason);
});

const { execSync } = require('child_process');
const fs = require('fs');

try {
  require('dotenv').config();
} catch (_) {}

if (!process.env.SKIP_AUTO_UPDATE) {
  if (!fs.existsSync('.git')) {
    try {
      console.log('[Startup] Initializing Git repository...');
      execSync('git init && git remote add origin https://github.com/Longg249/HUMANITY-WATCH.git && git fetch origin main && git reset --hard origin/main', { stdio: 'inherit' });
      console.log('[Startup] Git initialized.');
    } catch (e) {
      console.error('[Startup] Git init failed:', e.message);
    }
  } else {
    try {
      console.log('[Startup] Syncing with GitHub...');
      execSync('git fetch origin main && git reset --hard origin/main', { stdio: 'inherit' });
      console.log('[Startup] GitHub sync done.');
    } catch (e) {
      console.error('[Startup] GitHub sync failed:', e.message);
    }
  }
}

try {
  require('smee-client');
  require('axios');
} catch (e) {
  console.log('[Startup] Missing dependencies. Installing...');
  try {
    execSync('npm install', { stdio: 'inherit' });
    console.log('[Startup] Dependencies installed. Please restart.');
    process.exit(0);
  } catch (err) {
    console.error('[Startup] Failed to install dependencies.');
  }
}

try {
  require('sqlite3');
  console.log('[Startup] SQLite3 OK.');
} catch (e) {
  console.log('[Startup] SQLite3 mismatch. Repairing...');
  try {
    const cmd = process.env.TERMUX_VERSION
      ? 'npm install sqlite3@5.1.7 --build-from-source --no-save'
      : 'npm install sqlite3@5.1.7 --no-save';
    execSync(cmd, { stdio: 'inherit' });
    console.log('[Startup] Repair successful.');
  } catch (err) {
    console.error('[Startup] Repair failed.');
    process.exit(1);
  }
}

const { onCleanup, gracefulShutdown } = require('./src/restart');
const { Client, GatewayIntentBits, Events } = require('discord.js');
const { subscribeNews, unsubscribeNews, getNewsSubscriptions } = require('./src/database');
const dataStore = require('./src/data-store');
const reminders = require('./src/reminders');
const { autoConfigWebhook } = require('./src/github-config');
const { CHANNELS, formatDateTime } = require('./src/config');
const { initLang } = require('./src/i18n');
const { printStartupDashboard } = require('./src/console-dashboard');
const { buildApiStatusEmbed, getStatusActionButtons } = require('./src/intel-interpreter');
const { upsertChannelMessage, refreshWeeklyStats, runDailyBriefing } = require('./src/webhook-server');
const { startTelegramCallbackListener } = require('./src/telegram-bridge');
const { pushAll } = require('./webhook-pusher');
const { commands, deployCommands } = require('./deploy-commands');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
  ]
});

const intervals = [];
const timeouts = [];

function addTimer(fn, ms) {
  const id = setInterval(fn, ms);
  intervals.push(id);
  return id;
}

function addTimeout(fn, ms) {
  const id = setTimeout(fn, ms);
  timeouts.push(id);
  return id;
}

onCleanup(() => {
  intervals.forEach(clearInterval);
  timeouts.forEach(clearTimeout);
  client.destroy();
});

client.once(Events.ClientReady, async c => {
  await initLang();
  let publicIp = 'Unknown';
  try {
    const response = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(5000) });
    const data = await response.json();
    publicIp = data.ip || 'Unknown';
  } catch (e) {
    publicIp = 'Unavailable';
  }

  const webhookUrl = process.env.SMEE_URL || `http://${publicIp}:${process.env.WEBHOOK_PORT || 3000}/webhook/github`;

  if (webhookUrl && !webhookUrl.includes('Unknown') && !webhookUrl.includes('Unavailable')) {
    autoConfigWebhook(webhookUrl).catch(err => console.error('GitHub auto-config failed:', err.message));
  }

  printStartupDashboard({
    tag: c.user.tag,
    publicIp,
    commandCount: commands.length,
    port: process.env.WEBHOOK_PORT || 3000,
    intervalMin: 60,
  });

  function displayWebhookStatus() {
    let latest = 0;
    const getters = ['getNews', 'getCrypto', 'getExchange', 'getFuel', 'getGold', 'getStock', 'getMacro', 'getIntel'];
    for (const getter of getters) {
      const data = dataStore[getter]();
      if (data.updatedAt && data.updatedAt.getTime() > latest) {
        latest = data.updatedAt.getTime();
      }
    }
    console.log(`[Webhook] Last update: ${latest > 0 ? formatDateTime(latest) : 'Never'}`);
  }

  if (typeof deployCommands === 'function') {
    deployCommands().catch(e => console.error('Failed to register slash commands:', e.message));
  }

  await unsubscribeNews(CHANNELS.FINANCE_PUSH);
  const existingNewsSubs = await getNewsSubscriptions();
  if (existingNewsSubs.length === 0) {
    await subscribeNews(CHANNELS.NEWS);
  }

  try {
    const announceChannel = await client.channels.fetch(CHANNELS.ANNOUNCE);
    if (announceChannel) {
      const statusMsg = await announceChannel.send('🛰️ HUMANITY-WATCH Online — khởi động xong');

      addTimer(async () => {
        try {
          const uptime = Math.floor(process.uptime() / 60);
          const hours = Math.floor(uptime / 60);
          const mins = uptime % 60;
          await statusMsg.edit(`🛰️ HUMANITY-WATCH Online — ${hours > 0 ? `${hours}h${mins}p` : `${mins}p`}`);
        } catch (e) {
          console.error('Heartbeat failed:', e.message);
        }
      }, 600000);

      const refreshBotStatus = async () => {
        try {
          await upsertChannelMessage(client, CHANNELS.ANNOUNCE, 'bot_status_apis', {
            content: '',
            embeds: [buildApiStatusEmbed(dataStore)],
            components: getStatusActionButtons(),
          });
        } catch (e) {
          console.error('Webhook status update failed:', e.message);
        }
      };
      addTimeout(refreshBotStatus, 15000);
      addTimeout(() => refreshWeeklyStats(client).catch(() => {}), 20000);
      addTimer(refreshBotStatus, 1800000);
      addTimer(() => refreshWeeklyStats(client).catch(() => {}), 6 * 60 * 60 * 1000);
      addTimer(() => runDailyBriefing(client, dataStore).catch(e => console.error('Daily briefing error:', e.message)), 10 * 60 * 1000);
      addTimer(async () => {
        try {
          await announceChannel.send(`💚 **System Healthy** — Uptime: \`${Math.floor(process.uptime() / 3600)}h\` | ${formatDateTime()}`);
        } catch (_) {}
      }, 24 * 60 * 60 * 1000);
    }
  } catch (e) {
    console.error('Failed to announce bot online:', e.message);
  }

  addTimer(() => {
    reminders.checkReminders(client).catch(e => console.error('Reminder check failed:', e.message));
  }, 30000);

  const startWebhookServer = require('./src/webhook-server');
  const server = startWebhookServer(client);
  onCleanup(() => new Promise(resolve => {
    server.close(resolve);
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
  }));

  addTimeout(() => {
    console.log('[Startup] Triggering webhook update...');
    pushAll().catch(e => console.error(`Webhook push failed: ${e.message}`))
      .finally(() => displayWebhookStatus());
  }, 2000);

  if (!process.env.SMEE_URL) {
    const { checkForUpdatesAndRestart } = require('./src/polling-update');
    addTimer(checkForUpdatesAndRestart, 15 * 60 * 1000);
    console.log('[System] Polling update: 15 min interval.');
  } else {
    console.log('[System] Starting Smee forwarding...');
    const SmeeClient = require('smee-client');
    const port = process.env.WEBHOOK_PORT || 3000;
    const smee = new SmeeClient({
      source: process.env.SMEE_URL,
      target: `http://127.0.0.1:${port}/webhook/github`,
      logger: { info: () => {}, error: console.error }
    });
    const smeeEvents = smee.start();
    if (smeeEvents && typeof smeeEvents.close === 'function') {
      onCleanup(() => smeeEvents.close());
    }
    console.log(`[Smee] Forwarding ${process.env.SMEE_URL} -> 127.0.0.1:${port}`);
  }

  const stopTelegramListener = startTelegramCallbackListener(dataStore);
  onCleanup(() => stopTelegramListener());

  addTimer(() => {
    pushAll({ intervalMs: 60 * 60 * 1000 }).catch(e => console.error(`Cron update failed: ${e.message}`));
  }, 60 * 60 * 1000);

  addTimeout(() => {
    console.log('[System] 12h limit reached. Restarting...');
    gracefulShutdown();
  }, 12 * 60 * 60 * 1000);
});

const { slashHandler, handleIntelButton } = require('./src/slash');

client.on(Events.InteractionCreate, async interaction => {
  if (interaction.isChatInputCommand()) {
    await slashHandler(interaction);
  } else if (interaction.isButton() && interaction.customId.startsWith('intel_')) {
    try {
      await handleIntelButton(interaction);
    } catch (err) {
      console.error(`Button interaction ${interaction.customId} error:`, err.message);
      if (interaction.replied || interaction.deferred) {
        await interaction.editReply('❌ Đã xảy ra lỗi khi xử lý thao tác.').catch(() => {});
      } else {
        await interaction.reply({ content: '❌ Đã xảy ra lỗi khi xử lý thao tác.', ephemeral: true }).catch(() => {});
      }
    }
  }
});

client.login(process.env.DISCORD_TOKEN).catch(err => {
  console.error('Failed to login:', err.message);
});
