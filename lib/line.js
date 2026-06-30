const { messagingApi } = require('@line/bot-sdk');
const { getConfig, saveConfig } = require('./config');
const fs = require('fs');
const path = require('path');
const os = require('os');

async function sendLineMessage(message) {
  const config = getConfig();
  if (!config || !config.channelAccessToken || !config.userId) {
    throw new Error('LINE Configuration incomplete. Use "secretary config --token <token> --user <userId>" first.');
  }

  const client = new messagingApi.MessagingApiClient({
    channelAccessToken: config.channelAccessToken
  });

  try {
    await client.pushMessage({
      to: config.userId,
      messages: [{ type: 'text', text: message }]
    });
  } catch (error) {
    console.error('Error sending LINE message:', error.body || error.message);
    throw error;
  }
}

async function setupRichMenu() {
  const config = getConfig();
  if (!config || !config.channelAccessToken) {
    throw new Error('LINE Configuration missing.');
  }

  const client = new messagingApi.MessagingApiClient({
    channelAccessToken: config.channelAccessToken
  });

  // 1. Define Rich Menu Structure
  const richMenu = {
    size: { width: 2500, height: 843 },
    selected: true,
    name: "Secretary Moo Menu",
    chatBarText: "เมนูเลขาหมู",
    areas: [
      {
        bounds: { x: 0, y: 0, width: 833, height: 843 },
        action: { type: "message", text: "สรุปรายการนัดหมายและงานค้างของวันนี้ให้หน่อยค่ะ" }
      },
      {
        bounds: { x: 833, y: 0, width: 834, height: 843 },
        action: { type: "message", text: "แนะนำเวลาว่างวันนี้ให้หน่อยค่ะ" }
      },
      {
        bounds: { x: 1667, y: 0, width: 833, height: 843 },
        action: { type: "message", text: "เลขาคะ ช่วยจดงานใหม่ลง Notion ให้หน่อยค่ะ" }
      }
    ]
  };

  const tempImagePath = path.join(os.tmpdir(), `richmenu_${Date.now()}.png`);
  let richMenuId = null;
  try {
    // 2. Create Rich Menu - Fixed: SDK expects the object directly
    ({ richMenuId } = await client.createRichMenu(richMenu));
    console.log(`Created Rich Menu: ${richMenuId}`);

    // 3. Upload Image - Improved Design (Soft colors and better layout)
    const imageUrl = "https://placehold.jp/40/ffffff/4285f4/2500x843.png?text=%20%20%20%20%20%20%20%20%20%20%20%20📅%20สรุปวันนี้%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20🔍%20หาเวลาว่าง%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20📝%20จดงานใหม่";
    const axios = require('axios');
    console.log('Downloading menu image...');
    const imageResponse = await axios.get(imageUrl, { responseType: 'arraybuffer' });
    fs.writeFileSync(tempImagePath, imageResponse.data);
    console.log('Image saved to temp.');

    // Upload using direct axios with file stream
    const imageStream = fs.createReadStream(tempImagePath);
    await axios.post(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, imageStream, {
      headers: {
        'Authorization': `Bearer ${config.channelAccessToken}`,
        'Content-Type': 'image/png'
      }
    });
    
    console.log('Uploaded Rich Menu Image.');

    // 4. Set as Default for the configured user
    await client.setDefaultRichMenu(richMenuId);
    console.log('Set as default Rich Menu.');

    return richMenuId;
  } catch (error) {
    console.error('Failed to setup Rich Menu:', error.body || error.message);
    if (richMenuId) {
      try {
        await client.deleteRichMenu(richMenuId);
      } catch (cleanupError) {
        console.warn('Could not remove the incomplete Rich Menu:', cleanupError.message);
      }
    }
    throw error;
  } finally {
    if (fs.existsSync(tempImagePath)) fs.unlinkSync(tempImagePath);
  }
}

async function deleteRichMenu() {
  const config = getConfig();
  if (!config || !config.channelAccessToken) {
    throw new Error('LINE Configuration missing.');
  }

  const client = new messagingApi.MessagingApiClient({
    channelAccessToken: config.channelAccessToken
  });

  try {
    // 1. Unset default rich menu
    try {
      await client.cancelDefaultRichMenu();
      console.log('Unset default Rich Menu.');
    } catch (e) {
      console.warn('Could not unset default rich menu (might not be set).');
    }

    // 2. Get all rich menus and delete them
    const richMenuList = await client.getRichMenuList();
    if (richMenuList && richMenuList.richmenus) {
      for (const menu of richMenuList.richmenus) {
        await client.deleteRichMenu(menu.richMenuId);
        console.log(`Deleted Rich Menu: ${menu.richMenuId}`);
      }
    }

    return true;
  } catch (error) {
    console.error('Failed to delete Rich Menu:', error.body || error.message);
    throw error;
  }
}

module.exports = {
  saveConfig,
  getConfig,
  sendLineMessage,
  setupRichMenu,
  deleteRichMenu
};
