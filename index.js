const { Telegraf, Markup } = require('telegraf');
const { createClient } = require('@supabase/supabase-js');

// Sizning ma'lumotlaringiz
const BOT_TOKEN = '8434919468:AAEnWjGbnKHviY6obcApOUU003ju-p4idX0';
const SUPABASE_URL = 'https://henriuhrmmdymhioyqjn.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhlbnJpdWhybW1keW1oaW95cWpuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQxNTExNDMsImV4cCI6MjA3OTcyNzE0M30.JK6q_lZQrqbiI12I4XP-eKWzxRGn5TilxCd8-73JIQo';

const bot = new Telegraf(BOT_TOKEN);
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Savat ID olish yoki yaratish
async function getOrCreateCart(userId) {
  let { data: cart } = await supabase.from('carts').select('id').eq('user_id', userId).maybeSingle();

  if (!cart) {
    const { data: newCart, error } = await supabase
      .from('carts')
      .insert({ user_id: userId })
      .select('id')
      .single();
    if (error) throw error;
    return newCart.id;
  }
  return cart.id;
}

// Mahsulotlarni olish
async function getProducts() {
  const { data } = await supabase.from('products').select('*').eq('in_stock', true);
  return data || [];
}

// START
bot.start(ctx =>
  ctx.replyWithHTML(
    `Salom, <b>${ctx.from.first_name}</b>!\nDo'konimizga xush kelibsiz!`,
    Markup.keyboard([['Mahsulotlar', 'Savatcha']]).resize()
  )
);

// MAHSULOTLAR
bot.hears('Mahsulotlar', async ctx => {
  const products = await getProducts();
  if (!products?.length) return ctx.reply('Hozircha mahsulot yo‘q');

  for (const p of products) {
    await ctx.replyWithPhoto(
      p.image_url || 'https://via.placeholder.com/400',
      {
        caption: `<b>${p.name}</b>\n\n${p.description || ''}\n\nNarxi: <b>${Number(p.price).toLocaleString()} so‘m</b>`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '➕ Savatga qo‘shish', callback_data: `add_${p.id}` }]]
        }
      }
    );
  }
});

// SAVATGA QO‘SHISH (miqdor oshadi)
bot.action(/add_(.+)/, async ctx => {
  try {
    const productId = ctx.match[1];
    const userId = ctx.from.id;
    const cartId = await getOrCreateCart(userId);

    const { data: existing } = await supabase
      .from('cart_items')
      .select('id, quantity')
      .eq('cart_id', cartId)
      .eq('product_id', productId)
      .maybeSingle();

    if (existing) {
      await supabase
        .from('cart_items')
        .update({ quantity: existing.quantity + 1 })
        .eq('id', existing.id);
    } else {
      await supabase.from('cart_items').insert({
        cart_id: cartId,
        product_id: productId,
        quantity: 1
      });
    }

    await ctx.answerCbQuery('Savatga qo‘shildi!');
  } catch (err) {
    console.error(err);
    ctx.answerCbQuery('Xatolik yuz berdi');
  }
});

// SAVATCHA
bot.hears('Savatcha', async ctx => {
  try {
    const cartId = await getOrCreateCart(ctx.from.id);
    const { data: items } = await supabase
      .from('cart_items')
      .select('id, quantity, products(*)')
      .eq('cart_id', cartId);

    if (!items || items.length === 0) {
      return ctx.reply('Savatchangiz bo‘sh');
    }

    let total = 0;
    let text = '<b>Savatchangiz:</b>\n\n';
    const keyboard = [];

    for (const item of items) {
      const p = item.products;
      const sum = p.price * item.quantity;
      total += sum;
      text += `${p.name} × ${item.quantity} = <b>${sum.toLocaleString()} so‘m</b>\n\n`;
      keyboard.push([{ text: `❌ ${p.name}`, callback_data: `del_${item.id}` }]);
    }

    text += `Jami: <b>${total.toLocaleString()} so‘m</b>`;

    keyboard.push([{ text: 'Buyurtma berish', callback_data: 'checkout' }]);
    keyboard.push([{ text: 'Savatni bo‘shatish', callback_data: 'clear' }]);

    await ctx.replyWithHTML(text, { reply_markup: { inline_keyboard: keyboard } });
  } catch (err) {
    console.error(err);
    ctx.reply('Savatda xatolik');
  }
});

// ELEMENT O‘CHIRISH
bot.action(/del_(.+)/, async ctx => {
  await supabase.from('cart_items').delete().eq('id', ctx.match[1]);
  await ctx.answerCbQuery('O‘chirildi');
  ctx.deleteMessage();
});

// SAVATNI BO‘SHATISH
bot.action('clear', async ctx => {
  const cartId = await getOrCreateCart(ctx.from.id);
  await supabase.from('cart_items').delete().eq('cart_id', cartId);
  await ctx.answerCbQuery('Savat tozalandi');
  ctx.deleteMessage();
});

// BUYURTMA BERISH
const waitingCheckout = new Set();

bot.action('checkout', ctx => {
  waitingCheckout.add(ctx.from.id);
  ctx.replyWithHTML(`Buyurtma uchun ma'lumotlarni <b>bitta xabarda</b> yuboring:\n\n1. Ism familiya\n2. Telefon (+998...)\n3. Manzil\n4. Izoh (ixtiyoriy)\n\nMisol:\nAliyev Ali\n+998901234567\nToshkent, Yunusobod\nTezroq yetkazib bering`);
});

bot.on('text', async ctx => {
  if (!waitingCheckout.has(ctx.from.id)) return;
  waitingCheckout.delete(ctx.from.id);

  const lines = ctx.message.text.trim().split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length < 3) return ctx.reply('Kamida 3 qator kerak!');

  try {
    const userId = ctx.from.id;
    const cartId = await getOrCreateCart(userId);

    const { data: items } = await supabase
      .from('cart_items')
      .select('quantity, products(*)')
      .eq('cart_id', cartId);

    if (!items || items.length === 0) return ctx.reply('Savatcha bo‘sh!');

    let total = 0;
    const orderItems = [];

    for (const i of items) {
      total += i.products.price * i.quantity;
      orderItems.push({
        product_id: i.products.id,
        quantity: i.quantity,
        price_at_time: i.products.price
      });
    }

    // Buyurtma yaratish
    const { data: order } = await supabase
      .from('orders')
      .insert({
        user_id: userId,
        total_amount: total,
        customer_name: lines[0],
        phone: lines[1],
        address: lines[2],
        comment: lines.slice(3).join('\n') || null,
        status: 'new'
      })
      .select()
      .single();

    // Order itemlari
    for (const oi of orderItems) {
      await supabase.from('order_items').insert({ order_id: order.id, ...oi });
    }

    // Savatni tozalash
    await supabase.from('cart_items').delete().eq('cart_id', cartId);

    await ctx.replyWithHTML(`
<b>Buyurtmangiz qabul qilindi!</b>

Raqami: <code>#${order.id.slice(0, 8).toUpperCase()}</code>
Jami: <b>${total.toLocaleString()} so‘m</b>

Tez orada operator siz bilan bog‘lanadi!
    `);
  } catch (err) {
    console.error(err);
    ctx.reply('Buyurtma berishda xatolik yuz berdi');
  }
});

// Ishga tushirish
bot.launch();
console.log('Bot to‘liq ishga tushdi! Savat, buyurtma — hammasi ishlaydi');
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));