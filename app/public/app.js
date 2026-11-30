const PRODUCTS = [
  { id: 'backpack', name: 'Backpack', price: 29.99 },
  { id: 'bike-light', name: 'Bike Light', price: 9.99 },
  { id: 'bolt-tshirt', name: 'Bolt T-Shirt', price: 15.99 },
  { id: 'fleece-jacket', name: 'Fleece Jacket', price: 49.99 },
];
const USERS = { standard_user: 'ok', locked_user: 'locked' };
const TAX_RATE = 0.0825;

const { flags } = await fetch('/api/config').then((r) => r.json());
const flag = (id) => flags.includes(id);
const $ = (s) => document.querySelector(s);
const cart = new Map();

function show(view) {
  for (const id of ['login', 'products', 'cart', 'checkout', 'confirmation'])
    $(`#${id}-view`).hidden = id !== view;
}
const money = (n) => `$${n.toFixed(2)}`;
const roundCents = (n) => (flag('e7acb0') ? Math.floor(n * 100) / 100 : Math.round(n * 100) / 100);

function updateCount() {
  let n = 0; for (const q of cart.values()) n += q;
  $('[data-testid=cart-count]').textContent = String(n);
}

$('#login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const u = String(f.get('username')), p = String(f.get('password'));
  const err = $('#login-error');
  if (!u || !p) { err.textContent = 'Username and password are required'; err.hidden = false; return; }
  if (USERS[u] === 'locked') { err.textContent = 'This account is locked'; err.hidden = false; return; }
  if (!USERS[u] || p !== 'secret') { err.textContent = 'Invalid username or password'; err.hidden = false; return; }
  err.hidden = true;
  $('#user-badge').textContent = u; $('#user-badge').hidden = false; $('#cart-link').hidden = false;
  show('products'); renderProducts();
});

function renderProducts() {
  const list = $('#product-list'); list.innerHTML = ''; $('#products-loading').hidden = false;
  setTimeout(() => {
    $('#products-loading').hidden = true;
    for (const p of PRODUCTS) {
      const li = document.createElement('li');
      li.dataset.testid = `product-${p.id}`;
      li.innerHTML = `<span>${p.name}</span><span>${money(p.price)}</span>`;
      const b = document.createElement('button');
      b.textContent = 'Add to cart'; b.setAttribute('aria-label', `Add ${p.name} to cart`);
      b.addEventListener('click', () => { cart.set(p.id, (cart.get(p.id) ?? 0) + 1); updateCount(); });
      li.append(b); list.append(li);
    }
  }, flag('0bc4de') ? 4000 : 150);
}

function renderCart() {
  const ul = $('#cart-items'); ul.innerHTML = '';
  let subtotal = 0;
  for (const [id, qty] of cart) {
    const p = PRODUCTS.find((x) => x.id === id); subtotal += p.price * qty;
    const li = document.createElement('li'); li.dataset.testid = `cart-item-${id}`;
    li.innerHTML = `<span>${p.name} × ${qty}</span><span>${money(p.price * qty)}</span>`;
    const rm = document.createElement('button'); rm.textContent = 'Remove'; rm.setAttribute('aria-label', `Remove ${p.name}`);
    rm.addEventListener('click', () => { cart.delete(id); updateCount(); renderCart(); });
    li.append(rm); ul.append(li);
  }
  const tax = roundCents(subtotal * TAX_RATE);
  $('[data-testid=subtotal]').textContent = money(subtotal);
  $('[data-testid=tax]').textContent = money(tax);
  $('[data-testid=total]').textContent = money(subtotal + tax);
  $('#checkout-btn').disabled = cart.size === 0;
}

$('#cart-link').addEventListener('click', () => { show('cart'); renderCart(); });
$('#continue-shopping').addEventListener('click', () => show('products'));
if (flag('ac2fd3')) $('#checkout-btn').textContent = 'Continue to payment';
$('#checkout-btn').addEventListener('click', () => show('checkout'));

$('#checkout-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const first = String(f.get('firstName')).trim(), last = String(f.get('lastName')).trim(), zip = String(f.get('zip')).trim();
  const err = $('#checkout-error');
  const zipOk = flag('737c94') ? zip.length > 0 : /^\d{5}$/.test(zip);
  if (!first || !last) { err.textContent = 'First and last name are required'; err.hidden = false; return; }
  if (!zipOk) { err.textContent = 'ZIP code must be 5 digits'; err.hidden = false; return; }
  err.hidden = true;
  $('[data-testid=order-number]').textContent = `ORD-${Date.now().toString().slice(-6)}`;
  cart.clear(); updateCount(); show('confirmation');
});
