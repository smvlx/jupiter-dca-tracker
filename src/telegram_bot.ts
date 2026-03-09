import TelegramBot from 'node-telegram-bot-api';
import { RedisService } from './redis_service';
import { MongoService } from './mongo_service';

export interface MessageWithButtons {
  text: string;
  buttons: {
    text: string;
    url: string;
  }[][];
}

export interface MessageResult {
  messageId: number;
  chatId: number;
}

interface SettingsButton {
  text: string;
  callback_data: string;
}

// Add interface for user preferences
interface UserPreferences {
  chatId: number;
  filters: {
    minAmount: number;
    maxAmount: number;
    excludedTokens: string[];
    includedTokens: string[];
    useIncludeList: boolean;
  };
}

export class TelegramNotifier {
  private bot: TelegramBot;
  private redisService: RedisService;
  private mongoService: MongoService;
  private adminId: string;

  constructor(token: string, redisService: RedisService, mongoService: MongoService) {
    this.bot = new TelegramBot(token, { polling: true });
    this.redisService = redisService;
    this.mongoService = mongoService;
    this.adminId = process.env.ADMIN_USER_ID || '';
    this.setupCommands();
  }

  private isAdmin(userId: number): boolean {
    return userId.toString() === this.adminId;
  }

  private setupCommands() {
    // Regular user commands
    const userCommands = [
      { command: '/start', description: 'Start receiving DCA notifications' },
      { command: '/stop', description: 'Stop receiving DCA notifications' },
      { command: '/status', description: 'Check your subscription status' }
    ];

    // Admin-only commands
    const adminCommands = [
      { command: '/exclude', description: 'Exclude a token from notifications' },
      { command: '/include', description: 'Include a previously excluded token' },
      { command: '/listexcluded', description: 'List all excluded tokens' },
      { command: '/stats', description: 'Get bot statistics' }
    ];

    // Set commands based on user type
    this.bot.on('message', async (msg) => {
      if (this.isAdmin(msg.from?.id || 0)) {
        await this.bot.setMyCommands([...userCommands, ...adminCommands]);
      } else {
        await this.bot.setMyCommands(userCommands);
      }
    });

    // Regular user command handlers
    this.setupUserCommands();
    
    // Admin command handlers
    this.setupAdminCommands();
  }

  private setupUserCommands() {
    this.bot.onText(/\/start/, async (msg) => {
      const chatId = msg.chat.id;
      const isSubscribed = await this.redisService.isTelegramUserSubscribed(chatId);
      
      if (isSubscribed) {
        await this.bot.sendMessage(chatId, 'You are already subscribed to DCA notifications! 📈');
        return;
      }

      await this.redisService.addTelegramUser(chatId);
      await this.bot.sendMessage(
        chatId,
        '🎉 Welcome to the DCA Notification Bot!\n\n' +
        'You will now receive notifications about new DCA positions.\n\n' +
        'Commands:\n' +
        '/stop - Unsubscribe from notifications\n' +
        '/status - Check your subscription status'
      );
    });

    this.bot.onText(/\/stop/, async (msg) => {
      const chatId = msg.chat.id;
      await this.redisService.removeTelegramUser(chatId);
      await this.bot.sendMessage(
        chatId,
        '👋 You have been unsubscribed from DCA notifications.\n' +
        'Use /start to subscribe again!'
      );
    });

    this.bot.onText(/\/status/, async (msg) => {
      const chatId = msg.chat.id;
      const isSubscribed = await this.redisService.isTelegramUserSubscribed(chatId);
      await this.bot.sendMessage(
        chatId,
        isSubscribed 
          ? '✅ You are currently subscribed to DCA notifications!'
          : '❌ You are not subscribed to DCA notifications.\nUse /start to subscribe!'
      );
    });

    // Set min amount
    this.bot.onText(/\/setmin (\d+)/, async (msg, match) => {
      const chatId = msg.chat.id;
      const amount = parseInt(match?.[1] || '0');
      await this.mongoService.updateUserPreferences(chatId, { minAmount: amount });
      await this.bot.sendMessage(chatId, `✅ Minimum amount set to $${amount}`);
    });

    // Set max amount
    this.bot.onText(/\/setmax (\d+)/, async (msg, match) => {
      const chatId = msg.chat.id;
      const amount = parseInt(match?.[1] || '0');
      await this.mongoService.updateUserPreferences(chatId, { maxAmount: amount });
      await this.bot.sendMessage(chatId, `✅ Maximum amount set to $${amount}`);
    });

    // Add token to exclude list
    this.bot.onText(/\/exclude (.+)/, async (msg, match) => {
      const chatId = msg.chat.id;
      const token = match?.[1]?.trim();
      if (!token) return;

      const prefs = await this.mongoService.getUserPreferences(chatId);
      if (!prefs?.filters) return;

      const excludedTokens = [...new Set([...prefs.filters.excludedTokens, token])];
      await this.mongoService.updateUserPreferences(chatId, { excludedTokens });
      await this.bot.sendMessage(chatId, `✅ Token ${token} added to exclude list`);
    });

    // Add token to include list
    this.bot.onText(/\/include (.+)/, async (msg, match) => {
      const chatId = msg.chat.id;
      const token = match?.[1]?.trim();
      if (!token) return;

      const prefs = await this.mongoService.getUserPreferences(chatId);
      if (!prefs?.filters) return;

      const includedTokens = [...new Set([...prefs.filters.includedTokens, token])];
      await this.mongoService.updateUserPreferences(chatId, { includedTokens });
      await this.bot.sendMessage(chatId, `✅ Token ${token} added to include list`);
    });

    // Toggle include list mode
    this.bot.onText(/\/toggleinclude/, async (msg) => {
      const chatId = msg.chat.id;
      const prefs = await this.mongoService.getUserPreferences(chatId);
      if (!prefs?.filters) return;

      await this.mongoService.updateUserPreferences(chatId, {
        useIncludeList: !prefs.filters.useIncludeList
      });
      await this.bot.sendMessage(
        chatId, 
        !prefs.filters.useIncludeList
          ? '✅ Now showing only included tokens'
          : '✅ Now showing all tokens except excluded'
      );
    });

    // Show current filters
    this.bot.onText(/\/filters/, async (msg) => {
      const chatId = msg.chat.id;
      const prefs = await this.mongoService.getUserPreferences(chatId);
      if (!prefs?.filters) return;

      // Ensure all required fields are present with default values
      const filters = {
        minAmount: prefs.filters.minAmount ?? 0,
        maxAmount: prefs.filters.maxAmount ?? 1000000,
        excludedTokens: prefs.filters.excludedTokens ?? [],
        includedTokens: prefs.filters.includedTokens ?? [],
        useIncludeList: prefs.filters.useIncludeList ?? false
      };

      const message = this.formatSettingsMessage(filters);
      await this.bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
    });

    // Add settings command
    this.bot.onText(/\/settings/, async (msg) => {
      const chatId = msg.chat.id;
      await this.showSettingsMenu(chatId);
    });

    // Handle callback queries from buttons
    this.bot.on('callback_query', async (query) => {
      if (!query.message) return;
      
      const chatId = query.message.chat.id;
      const messageId = query.message.message_id;
      const data = query.data || '';

      if (data.startsWith('set_')) {
        await this.handleSettingsCallback(chatId, data, messageId);
      }
    });
  }

  private formatSettingsMessage(filters: Required<UserPreferences['filters']>) {
    return `
🔧 *DCA Settings*

Configure your notification preferences:

💰 *Amount Range:* $${filters.minAmount} - $${filters.maxAmount}
_Receive notifications only for DCAs within this USD value range_

📋 *Current Mode:* ${filters.useIncludeList ? '*Include List* ✅' : '*Exclude List* 🚫'}
_Include List: Only show DCAs for specific tokens_
_Exclude List: Show all DCAs except for specific tokens_

🔒 *Token Lists:*
• Excluded (${filters.excludedTokens.length}): _Tokens to ignore_
• Included (${filters.includedTokens.length}): _Tokens to track_

Use buttons below to modify settings.`;
  }

  private async handleSettingsCallback(chatId: number, data: string, messageId: number) {
    const prefs = await this.mongoService.getUserPreferences(chatId);
    if (!prefs?.filters) return;

    switch (data) {
      case 'set_amount':
        const amountMessage = `
💰 *Amount Range Settings*

Current range: $${prefs.filters.minAmount} - $${prefs.filters.maxAmount}

Use these commands to update:
• /setmin <amount> - Set minimum USD value
• /setmax <amount> - Set maximum USD value

Example: /setmin 1000

_This helps filter out DCAs that are too small or too large_`;

        await this.bot.editMessageText(amountMessage, {
          chat_id: chatId,
          message_id: messageId,
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [[
              { text: '« Back to Settings', callback_data: 'set_back' }
            ]]
          }
        });
        break;

      case 'set_exclude':
        const excludeMessage = `
🚫 *Exclude List Settings*

Current excluded tokens:
${this.formatTokenList(prefs.filters.excludedTokens)}

Use this command to add:
• /exclude <token_address>

_Tokens in this list will be ignored in notifications_
${!prefs.filters.useIncludeList ? '_(Currently active)_' : '_(Not active in Include List mode)_'}`;

        await this.bot.editMessageText(excludeMessage, {
          chat_id: chatId,
          message_id: messageId,
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [[
              { text: '« Back to Settings', callback_data: 'set_back' }
            ]]
          }
        });
        break;

      case 'set_include':
        const includeMessage = `
✅ *Include List Settings*

Current included tokens:
${this.formatTokenList(prefs.filters.includedTokens)}

Use this command to add:
• /include <token_address>

_Only tokens in this list will be shown in notifications_
${prefs.filters.useIncludeList ? '_(Currently active)_' : '_(Not active in Exclude List mode)_'}`;

        await this.bot.editMessageText(includeMessage, {
          chat_id: chatId,
          message_id: messageId,
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [[
              { text: '« Back to Settings', callback_data: 'set_back' }
            ]]
          }
        });
        break;

      case 'set_toggle_mode':
        await this.mongoService.updateUserPreferences(chatId, {
          useIncludeList: !prefs.filters.useIncludeList
        });
        await this.showSettingsMenu(chatId, messageId);
        break;

      case 'set_back':
        await this.showSettingsMenu(chatId, messageId);
        break;

      case 'set_view':
        await this.showCurrentSettings(chatId, messageId);
        break;
    }
  }

  private formatTokenList(tokens: string[]): string {
    return tokens.length > 0 
      ? tokens.map(t => `• ${t}`).join('\n')
      : 'None';
  }

  private async showCurrentSettings(chatId: number, messageId?: number) {
    const prefs = await this.mongoService.getUserPreferences(chatId);
    if (!prefs?.filters) return;

    const message = `
🔧 *Current DCA Settings*

💰 *Amount Range:* $${prefs.filters.minAmount} - $${prefs.filters.maxAmount}

🚫 *Excluded Tokens:* ${this.formatTokenList(prefs.filters.excludedTokens)}

✅ *Included Tokens:* ${this.formatTokenList(prefs.filters.includedTokens)}

📋 *Mode:* ${prefs.filters.useIncludeList 
  ? 'Showing only included tokens'
  : 'Showing all except excluded'}`;

    if (messageId) {
      await this.bot.editMessageText(message, {
        chat_id: chatId,
        message_id: messageId,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [[
            { text: '« Back to Settings', callback_data: 'set_back' }
          ]]
        }
      });
    } else {
      await this.bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
    }
  }

  private setupAdminCommands() {
    // Exclude token command
    this.bot.onText(/\/exclude (.+)/, async (msg, match) => {
      if (!this.isAdmin(msg.from?.id || 0)) {
        await this.bot.sendMessage(msg.chat.id, '⛔️ This command is only available to admins.');
        return;
      }

      const token = match?.[1]?.trim();
      if (!token) {
        await this.bot.sendMessage(msg.chat.id, '❌ Please provide a token address.');
        return;
      }

      const success = await this.redisService.addExcludedToken(token);
      await this.bot.sendMessage(
        msg.chat.id,
        success 
          ? `✅ Token \`${token}\` has been excluded from notifications.`
          : `ℹ️ Token \`${token}\` was already excluded.`,
        { parse_mode: 'Markdown' }
      );
    });

    // Include token command
    this.bot.onText(/\/include (.+)/, async (msg, match) => {
      if (!this.isAdmin(msg.from?.id || 0)) {
        await this.bot.sendMessage(msg.chat.id, '⛔️ This command is only available to admins.');
        return;
      }

      const token = match?.[1]?.trim();
      if (!token) {
        await this.bot.sendMessage(msg.chat.id, '❌ Please provide a token address.');
        return;
      }

      const success = await this.redisService.removeExcludedToken(token);
      await this.bot.sendMessage(
        msg.chat.id,
        success 
          ? `✅ Token \`${token}\` has been included in notifications.`
          : `ℹ️ Token \`${token}\` was not excluded.`,
        { parse_mode: 'Markdown' }
      );
    });

    // List excluded tokens command
    this.bot.onText(/\/listexcluded/, async (msg) => {
      if (!this.isAdmin(msg.from?.id || 0)) {
        await this.bot.sendMessage(msg.chat.id, '⛔️ This command is only available to admins.');
        return;
      }

      const excludedTokens = await this.redisService.getExcludedTokens();
      if (excludedTokens.length === 0) {
        await this.bot.sendMessage(msg.chat.id, 'No tokens are currently excluded.');
        return;
      }

      const message = `*Excluded Tokens:*\n\n${excludedTokens.map(token => 
        `• \`${token}\``
      ).join('\n')}`;

      await this.bot.sendMessage(msg.chat.id, message, { parse_mode: 'Markdown' });
    });

    this.bot.onText(/\/stats/, async (msg) => {
      if (!this.isAdmin(msg.from?.id || 0)) {
        await this.bot.sendMessage(msg.chat.id, '⛔️ This command is only available to admins.');
        return;
      }

      try {
        const stats = await this.mongoService.getStats();
        if (!stats) {
          await this.bot.sendMessage(msg.chat.id, '❌ Failed to get statistics');
          return;
        }

        const subscribers = await this.redisService.getAllTelegramUsers();

        const message = `
📊 *Bot Statistics*

👥 *Users:*
• Bot Subscribers: ${subscribers.length}
• Unique DCA Users: ${stats.uniqueUsers}

📈 *DCA Activity:*
• Total DCAs: ${stats.totalDcas}
• Active DCAs: ${stats.activeDcas}
• Closed DCAs: ${stats.closedDcas}

💰 *Volume:*
• Total Volume: $${stats.totalUsdVolume.toLocaleString(undefined, {
  maximumFractionDigits: 2
})}
• Avg. per DCA: $${(stats.totalUsdVolume / stats.totalDcas).toLocaleString(undefined, {
  maximumFractionDigits: 2
})}`;

        await this.bot.sendMessage(msg.chat.id, message, { parse_mode: 'Markdown' });
      } catch (error) {
        console.error('Error sending stats:', error);
        await this.bot.sendMessage(msg.chat.id, '❌ Error getting statistics');
      }
    });
  }

  async sendNotification(messageData: MessageWithButtons): Promise<MessageResult | null> {
    try {
      const subscribers = await this.redisService.getAllTelegramUsers();
      let result: MessageResult | null = null;

      const inlineKeyboard = messageData.buttons.map(row => 
        row.map(button => ({
          text: button.text,
          url: button.url
        }))
      );

      for (const chatId of subscribers) {
        try {
          const sent = await this.bot.sendMessage(chatId, messageData.text, {
            parse_mode: 'Markdown',
            disable_web_page_preview: true,
            reply_markup: {
              inline_keyboard: inlineKeyboard
            }
          });
          
          // Store the first successful message info
          if (!result) {
            result = {
              messageId: sent.message_id,
              chatId: sent.chat.id
            };
          }
        } catch (error: any) {
          if (error.response?.statusCode === 403) {
            console.log(`Removing blocked user ${chatId}`);
            await this.redisService.removeTelegramUser(chatId);
          } else {
            console.error(`Error sending message to ${chatId}:`, error);
          }
        }
      }

      return result;
    } catch (error) {
      console.error('Error sending notifications:', error);
      return null;
    }
  }

  async sendMessageToUser(chatId: number, messageData: MessageWithButtons): Promise<MessageResult | null> {
    try {
      const inlineKeyboard = messageData.buttons.map(row =>
        row.map(button => ({
          text: button.text,
          url: button.url
        }))
      );

      const sent = await this.bot.sendMessage(chatId, messageData.text, {
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: inlineKeyboard
        }
      });

      return {
        messageId: sent.message_id,
        chatId: sent.chat.id
      };
    } catch (error: any) {
      if (error.response?.statusCode === 403) {
        console.log(`Removing blocked user ${chatId}`);
        await this.redisService.removeTelegramUser(chatId);
      } else {
        console.error(`Error sending message to ${chatId}:`, error);
      }
      return null;
    }
  }

  async sendCloseNotification(message: string, chatId: number, replyToMessageId: number): Promise<void> {
    try {
      await this.bot.sendMessage(chatId, message, {
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
        reply_to_message_id: replyToMessageId
      });
    } catch (error) {
      console.error('Error sending close notification:', error);
    }
  }

  async sendAdminNotification(message: string): Promise<void> {
    const adminId = process.env.ADMIN_USER_ID;
    if (!adminId) {
      console.error('ADMIN_USER_ID not set in environment variables');
      return;
    }

    try {
      await this.bot.sendMessage(parseInt(adminId), message, {
        parse_mode: 'Markdown',
        disable_web_page_preview: true
      });
    } catch (error) {
      console.error('Error sending admin notification:', error);
    }
  }

  async isHealthy(): Promise<boolean> {
    try {
      if (!this.bot) {
        return false;
      }
      const botInfo = await this.bot.getMe();
      return !!botInfo.id;
    } catch (error) {
      console.error('Error checking bot health:', error);
      return false;
    }
  }

  addCommand(command: string, handler: (msg: any) => Promise<void>) {
    this.bot.onText(new RegExp(command), async (msg) => {
      try {
        if (!this.isAdmin(msg.from?.id || 0)) {
          await this.bot.sendMessage(msg.chat.id, '⛔️ This command is only available to admins.');
          return;
        }
        await handler(msg);
      } catch (error) {
        console.error(`Error handling command ${command}:`, error);
      }
    });
  }

  private async showSettingsMenu(chatId: number, messageId?: number) {
    const prefs = await this.mongoService.getUserPreferences(chatId);
    if (!prefs?.filters) return;

    // Ensure all required fields are present with default values
    const filters = {
      minAmount: prefs.filters.minAmount ?? 0,
      maxAmount: prefs.filters.maxAmount ?? 1000000,
      excludedTokens: prefs.filters.excludedTokens ?? [],
      includedTokens: prefs.filters.includedTokens ?? [],
      useIncludeList: prefs.filters.useIncludeList ?? false
    };

    const keyboard = {
      inline_keyboard: [
        [
          { text: '💰 Amount Range', callback_data: 'set_amount' }
        ],
        [
          { text: '🚫 Excluded Tokens', callback_data: 'set_exclude' },
          { text: '✅ Included Tokens', callback_data: 'set_include' }
        ],
        [
          { 
            text: filters.useIncludeList ? 'Mode: Include List ✅' : 'Mode: Exclude List 🚫', 
            callback_data: 'set_toggle_mode' 
          }
        ],
        [
          { text: '📊 View Current Settings', callback_data: 'set_view' }
        ]
      ]
    };

    const message = this.formatSettingsMessage(filters);

    if (messageId) {
      await this.bot.editMessageText(message, {
        chat_id: chatId,
        message_id: messageId,
        parse_mode: 'Markdown',
        reply_markup: keyboard
      });
    } else {
      await this.bot.sendMessage(chatId, message, {
        parse_mode: 'Markdown',
        reply_markup: keyboard
      });
    }
  }
}
