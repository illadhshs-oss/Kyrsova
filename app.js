(() => {
    'use strict';

    const CART_KEY = 'rozsadnyk_cart';

    //Допоміжні функції
    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatPrice(val) {
        const num = Number(val) || 0;
        return Number.isInteger(num) ? `${num} грн` : `${num.toFixed(2).replace('.', ',')} грн`;
    }

    function formatDate(iso) {
        if (!iso) return '—';
        const d = new Date(iso.replace(' ', 'T'));
        if (Number.isNaN(d.getTime())) return iso;
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    function formatBytes(bytes) {
        const b = Number(bytes) || 0;
        if (b < 1024) return `${b} Б`;
        if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} КБ`;
        return `${(b / (1024 * 1024)).toFixed(2)} МБ`;
    }

    function getRoleLabel(role) {
        if (role === 'admin') return 'Адміністратор';
        if (role === 'staff') return 'Працівник';
        return 'Клієнт';
    }

    function getStatusLabel(status) {
        if (status === 'shipped') return 'Відвантажене';
        if (status === 'accepted') return 'Прийняте';
        if (status === 'blocked') return 'Заблокований';
        return 'Активний';
    }

    function showMessage(el, text, isError = false) {
        if (!el) return;
        el.textContent = text;
        el.hidden = false;
        el.className = isError ? 'msg-error' : 'msg-ok';
    }

    async function apiFetch(url, options = {}) {
        const res = await fetch(url, {
            credentials: 'same-origin',
            ...options,
        });
        let data = {};
        try {
            data = await res.json();
        } catch {
            data = {};
        }
        if (!res.ok) {
            throw new Error(data.error || `Помилка запиту (${res.status})`);
        }
        return data;
    }

    //Кошик (localStorage)
    function getCart() {
        try {
            const raw = localStorage.getItem(CART_KEY);
            const parsed = JSON.parse(raw || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    function saveCart(cart) {
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
        updateCartCount();
    }

    function updateCartCount() {
        const count = getCart().reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
        document.querySelectorAll('#cart-count').forEach((el) => {
            el.textContent = String(count);
        });
    }

    function addToCart(plant, qty = 1) {
        const cart = getCart();
        const addQty = Math.max(1, Number(qty) || 1);
        const existing = cart.find((i) => Number(i.id) === Number(plant.id));
        const maxStock = Number(plant.stock) || 0;

        if (maxStock <= 0) {
            alert('Цієї рослини зараз немає в наявності.');
            return;
        }

        if (existing) {
            existing.qty = Math.min(maxStock, existing.qty + addQty);
            existing.price = Number(plant.price);
            existing.name = plant.name;
            existing.stock = maxStock;
        } else {
            cart.push({
                id: Number(plant.id),
                name: plant.name,
                price: Number(plant.price),
                qty: Math.min(maxStock, addQty),
                stock: maxStock,
            });
        }
        saveCart(cart);
    }

    //Сесія та навігація
    let currentUser = null;

    async function loadCurrentUser() {
        try {
            const data = await apiFetch('api/auth.php?action=me');
            currentUser = data.user || null;
        } catch {
            currentUser = null;
        }
        updateHeaderNav();
        return currentUser;
    }

    function updateHeaderNav() {
        const nav = document.querySelector('header nav');
        if (!nav) return;

        // Обробка кнопок "Вийти"
        nav.querySelectorAll('a[href="login.html"]').forEach((link) => {
            const label = link.textContent.trim().toLowerCase();
            if (label === 'вийти') {
                link.addEventListener('click', async (e) => {
                    e.preventDefault();
                    try {
                        await apiFetch('api/auth.php?action=logout', { method: 'POST' });
                    } catch {
                        // ігноруємо помилку при виході
                    }
                    window.location.href = 'login.html';
                });
            } else if (label === 'вхід' && currentUser) {
                link.textContent = currentUser.role === 'customer' ? 'Кабінет' : 'Робочий кабінет';
                link.href = currentUser.role === 'customer' ? 'account.html' : 'dashboard.html';
            }
        });
    }

    //1. index.html — Каталог
    function initCatalogPage() {
        const grid = document.getElementById('grid');
        if (!grid) return;

        const searchInput = document.getElementById('search');
        const seasonSelect = document.getElementById('season');
        const priceMin = document.getElementById('price-min');
        const priceMax = document.getElementById('price-max');
        const inStock = document.getElementById('in-stock');
        const sortSelect = document.getElementById('sort');
        const resetBtn = document.getElementById('reset');
        const resultCount = document.getElementById('result-count');
        const loading = document.getElementById('loading');
        const loadError = document.getElementById('load-error');
        const empty = document.getElementById('empty');
        const catRadios = document.querySelectorAll('input[name="cat"]');

        let plantsCache = [];

        async function loadPlants() {
            const params = new URLSearchParams();
            if (searchInput && searchInput.value.trim()) params.set('search', searchInput.value.trim());
            const activeCat = document.querySelector('input[name="cat"]:checked');
            if (activeCat && activeCat.value) params.set('cat', activeCat.value);
            if (seasonSelect && seasonSelect.value) params.set('season', seasonSelect.value);
            if (priceMin && priceMin.value !== '') params.set('price_min', priceMin.value);
            if (priceMax && priceMax.value !== '') params.set('price_max', priceMax.value);
            if (inStock && inStock.checked) params.set('in_stock', '1');
            if (sortSelect && sortSelect.value) params.set('sort', sortSelect.value);

            if (loading) loading.hidden = false;
            if (loadError) loadError.hidden = true;
            if (empty) empty.hidden = true;
            grid.innerHTML = '';

            try {
                const data = await apiFetch(`api/plants.php?${params.toString()}`);
                plantsCache = data.plants || [];
                if (loading) loading.hidden = true;

                if (resultCount) {
                    resultCount.textContent = `Знайдено рослин: ${plantsCache.length}`;
                }

                if (plantsCache.length === 0) {
                    if (empty) empty.hidden = false;
                    return;
                }

                grid.innerHTML = plantsCache.map((p) => {
                    const imgSrc = p.image ? escapeHtml(p.image) : 'img/thuja.jpg';
                    const stockNum = Number(p.stock) || 0;
                    return `
                        <article>
                            <img src="${imgSrc}" alt="${escapeHtml(p.name)}">
                            <h3><a href="plant.html?id=${p.id}">${escapeHtml(p.name)}</a></h3>
                            <p class="latin">${escapeHtml(p.latin || '')}</p>
                            <p class="stock">${stockNum > 0 ? `В наявності: ${stockNum}` : 'Немає в наявності'}</p>
                            <div class="card-foot">
                                <span class="price">${formatPrice(p.price)}</span>
                                <button type="button" class="btn add-cart-btn" data-id="${p.id}" ${stockNum <= 0 ? 'disabled' : ''}>У кошик</button>
                            </div>
                        </article>
                    `;
                }).join('');

                grid.querySelectorAll('.add-cart-btn').forEach((btn) => {
                    btn.addEventListener('click', () => {
                        const plant = plantsCache.find((x) => Number(x.id) === Number(btn.dataset.id));
                        if (plant) {
                            addToCart(plant, 1);
                            btn.textContent = 'Додано';
                            setTimeout(() => { btn.textContent = 'У кошик'; }, 900);
                        }
                    });
                });
            } catch {
                if (loading) loading.hidden = true;
                if (loadError) loadError.hidden = false;
            }
        }

        let searchTimer = null;
        if (searchInput) {
            searchInput.addEventListener('input', () => {
                clearTimeout(searchTimer);
                searchTimer = setTimeout(loadPlants, 250);
            });
        }
        catRadios.forEach((r) => r.addEventListener('change', loadPlants));
        if (seasonSelect) seasonSelect.addEventListener('change', loadPlants);
        if (priceMin) priceMin.addEventListener('change', loadPlants);
        if (priceMax) priceMax.addEventListener('change', loadPlants);
        if (inStock) inStock.addEventListener('change', loadPlants);
        if (sortSelect) sortSelect.addEventListener('change', loadPlants);

        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                if (searchInput) searchInput.value = '';
                const allCat = document.querySelector('input[name="cat"][value=""]');
                if (allCat) allCat.checked = true;
                if (seasonSelect) seasonSelect.value = '';
                if (priceMin) priceMin.value = '';
                if (priceMax) priceMax.value = '';
                if (inStock) inStock.checked = false;
                if (sortSelect) sortSelect.value = 'name';
                loadPlants();
            });
        }

        loadPlants();
    }

    //2. plant.html — Детальна картка
    async function initPlantPage() {
        const plantArticle = document.getElementById('plant');
        if (!plantArticle) return;

        const notFound = document.getElementById('plant-not-found');
        const params = new URLSearchParams(window.location.search);
        const id = params.get('id');

        if (!id) {
            plantArticle.hidden = true;
            if (notFound) notFound.hidden = false;
            return;
        }

        try {
            const data = await apiFetch(`api/plants.php?id=${encodeURIComponent(id)}`);
            const p = data.plant;
            if (!p) throw new Error('not found');

            document.title = `Розсадник: ${p.name}`;
            const img = document.getElementById('plant-image');
            if (img) {
                img.src = p.image || 'img/thuja.jpg';
                img.alt = p.name;
            }
            document.getElementById('plant-name').textContent = p.name;
            document.getElementById('plant-latin').textContent = p.latin || '';
            document.getElementById('plant-price').textContent = formatPrice(p.price);
            const stockNum = Number(p.stock) || 0;
            document.getElementById('plant-stock').textContent = stockNum > 0 ? `В наявності: ${stockNum}` : 'Немає в наявності';
            document.getElementById('plant-category').textContent = p.category || '—';
            document.getElementById('plant-height').textContent = p.height || '—';
            document.getElementById('plant-pot').textContent = p.pot || '—';
            document.getElementById('plant-season').textContent = p.season || '—';
            document.getElementById('plant-light').textContent = p.light || '—';
            document.getElementById('plant-frost').textContent = p.frost ?? '—';
            document.getElementById('plant-description').textContent = p.description || '';

            const qtyInput = document.getElementById('plant-qty');
            const addBtn = document.getElementById('add-to-cart');
            if (qtyInput) qtyInput.max = String(Math.max(1, stockNum));
            if (addBtn) {
                addBtn.disabled = stockNum <= 0;
                addBtn.addEventListener('click', () => {
                    const qty = Math.max(1, Number(qtyInput ? qtyInput.value : 1) || 1);
                    addToCart(p, qty);
                    addBtn.textContent = 'Додано в кошик';
                    setTimeout(() => { addBtn.textContent = 'У кошик'; }, 1000);
                });
            }
        } catch {
            plantArticle.hidden = true;
            if (notFound) notFound.hidden = false;
        }
    }

    //3. cart.html — Кошик та оформлення
    function initCartPage() {
        const cartTable = document.getElementById('cart-table');
        if (!cartTable) return;

        const cartEmpty = document.getElementById('cart-empty');
        const cartBody = document.getElementById('cart-body');
        const cartTotalEl = document.getElementById('cart-total');
        const orderTotalEl = document.getElementById('order-total');
        const orderForm = document.getElementById('order-form');
        const orderMessage = document.getElementById('order-message');
        const paymentSelect = document.getElementById('payment');
        const cardDetails = document.getElementById('card-details');

        function renderCart() {
            const cart = getCart();
            if (cart.length === 0) {
                cartTable.hidden = true;
                if (cartEmpty) cartEmpty.hidden = false;
                if (cartTotalEl) cartTotalEl.textContent = '0';
                if (orderTotalEl) orderTotalEl.textContent = '0';
                return;
            }

            cartTable.hidden = false;
            if (cartEmpty) cartEmpty.hidden = true;

            let total = 0;
            cartBody.innerHTML = cart.map((item, idx) => {
                const qty = Math.max(1, Number(item.qty) || 1);
                const price = Number(item.price) || 0;
                const sum = qty * price;
                total += sum;
                return `
                    <tr>
                        <td>${escapeHtml(item.name)}</td>
                        <td>${formatPrice(price)}</td>
                        <td><input type="number" min="1" max="${item.stock || 999}" value="${qty}" data-idx="${idx}" class="cart-qty-input"></td>
                        <td>${formatPrice(sum)}</td>
                        <td><button type="button" class="btn btn-danger btn-small cart-del-btn" data-idx="${idx}">Видалити</button></td>
                    </tr>
                `;
            }).join('');

            const formatted = Number.isInteger(total) ? String(total) : total.toFixed(2);
            if (cartTotalEl) cartTotalEl.textContent = formatted;
            if (orderTotalEl) orderTotalEl.textContent = formatted;

            cartBody.querySelectorAll('.cart-qty-input').forEach((input) => {
                input.addEventListener('change', () => {
                    const c = getCart();
                    const idx = Number(input.dataset.idx);
                    if (c[idx]) {
                        c[idx].qty = Math.max(1, Number(input.value) || 1);
                        saveCart(c);
                        renderCart();
                    }
                });
            });

            cartBody.querySelectorAll('.cart-del-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const c = getCart();
                    c.splice(Number(btn.dataset.idx), 1);
                    saveCart(c);
                    renderCart();
                });
            });
        }

        if (paymentSelect && cardDetails) {
            paymentSelect.addEventListener('change', () => {
                cardDetails.hidden = paymentSelect.value !== 'card-online';
            });
        }

        if (currentUser) {
            const nameInput = document.getElementById('customer-name');
            const phoneInput = document.getElementById('customer-phone');
            if (nameInput && !nameInput.value) nameInput.value = currentUser.login;
            if (phoneInput && !phoneInput.value && currentUser.phone) phoneInput.value = currentUser.phone;
        }

        if (orderForm) {
            orderForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const cart = getCart();
                if (cart.length === 0) {
                    showMessage(orderMessage, 'Кошик порожній. Додайте рослини перед оформленням.', true);
                    return;
                }

                const payload = {
                    customer_name: document.getElementById('customer-name').value.trim(),
                    customer_phone: document.getElementById('customer-phone').value.trim(),
                    delivery: document.getElementById('delivery').value,
                    address: document.getElementById('address').value.trim(),
                    payment: document.getElementById('payment').value,
                    comment: document.getElementById('comment').value.trim(),
                    items: cart.map((i) => ({ id: i.id, qty: i.qty })),
                };

                try {
                    const data = await apiFetch('api/orders.php', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload),
                    });
                    saveCart([]);
                    renderCart();
                    orderForm.reset();
                    if (cardDetails) cardDetails.hidden = true;
                    showMessage(orderMessage, `Замовлення №${data.order_id} успішно оформлено на суму ${formatPrice(data.total)}.`);
                } catch (err) {
                    showMessage(orderMessage, err.message, true);
                }
            });
        }

        renderCart();
    }

    //4. login.html — Вхід
    function initLoginPage() {
        const form = document.getElementById('login-form');
        if (!form) return;

        const errorEl = document.getElementById('error');
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (errorEl) errorEl.hidden = true;

            const login = document.getElementById('login').value.trim();
            const password = document.getElementById('password').value;

            try {
                const data = await apiFetch('api/auth.php?action=login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ login, password }),
                });
                const role = data.user.role;
                if (role === 'admin' || role === 'staff') {
                    window.location.href = 'dashboard.html';
                } else {
                    window.location.href = 'account.html';
                }
            } catch (err) {
                showMessage(errorEl, err.message, true);
            }
        });
    }

    //5. register.html — Реєстрація
    function initRegisterPage() {
        const form = document.getElementById('register-form');
        if (!form) return;

        const msgEl = document.getElementById('register-message');
        const pw1 = document.getElementById('reg-password');
        const pw2 = document.getElementById('reg-password2');
        const showPw = document.getElementById('show-password');

        if (showPw && pw1 && pw2) {
            showPw.addEventListener('change', () => {
                const type = showPw.checked ? 'text' : 'password';
                pw1.type = type;
                pw2.type = type;
            });
        }

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const login = document.getElementById('reg-login').value.trim();
            const phone = document.getElementById('reg-phone').value.trim();
            const password = pw1.value;

            if (password !== pw2.value) {
                showMessage(msgEl, 'Паролі не збігаються.', true);
                return;
            }

            try {
                await apiFetch('api/auth.php?action=register', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ login, phone, password }),
                });
                showMessage(msgEl, 'Реєстрація успішна! Перенаправляємо на сторінку входу...');
                form.reset();
                setTimeout(() => { window.location.href = 'login.html'; }, 1200);
            } catch (err) {
                showMessage(msgEl, err.message, true);
            }
        });
    }

    //6. account.html — Особистий кабінет клієнта
    async function initAccountPage() {
        const loginEl = document.getElementById('user-login');
        if (!loginEl) return;

        if (!currentUser) {
            window.location.href = 'login.html';
            return;
        }

        loginEl.textContent = currentUser.login;
        const phoneEl = document.getElementById('user-phone');
        if (phoneEl) phoneEl.textContent = currentUser.phone || '—';

        // Замовлення
        const ordersEmpty = document.getElementById('orders-empty');
        const ordersTable = document.getElementById('orders-table');
        const ordersBody = document.getElementById('orders-body');

        try {
            const data = await apiFetch('api/orders.php');
            const orders = data.orders || [];
            if (orders.length === 0) {
                if (ordersTable) ordersTable.hidden = true;
                if (ordersEmpty) ordersEmpty.hidden = false;
            } else {
                if (ordersTable) ordersTable.hidden = false;
                if (ordersEmpty) ordersEmpty.hidden = true;
                ordersBody.innerHTML = orders.map((o) => {
                    const itemsText = (o.items || [])
                        .map((it) => `${escapeHtml(it.plant_name)} × ${it.quantity}`)
                        .join(', ');
                    return `
                        <tr>
                            <td>${o.id}</td>
                            <td>${formatDate(o.created_at)}</td>
                            <td>${itemsText || '—'}</td>
                            <td>${formatPrice(o.total)}</td>
                            <td>${getStatusLabel(o.status)}</td>
                        </tr>
                    `;
                }).join('');
            }
        } catch {
            if (ordersTable) ordersTable.hidden = true;
            if (ordersEmpty) {
                ordersEmpty.hidden = false;
                ordersEmpty.textContent = 'Не вдалося завантажити замовлення.';
            }
        }

        // Повідомлення від адміністратора
        const msgTable = document.getElementById('user-messages-table');
        const msgEmpty = document.getElementById('user-messages-empty');
        const msgBody = document.getElementById('user-messages-body');
        if (msgBody) {
            try {
                const data = await apiFetch('api/auth.php?action=messages');
                const messages = data.messages || [];
                if (messages.length === 0) {
                    if (msgTable) msgTable.hidden = true;
                    if (msgEmpty) msgEmpty.hidden = false;
                } else {
                    if (msgTable) msgTable.hidden = false;
                    if (msgEmpty) msgEmpty.hidden = true;
                    msgBody.innerHTML = messages.map((m) => `
                        <tr>
                            <td>${formatDate(m.created_at)}</td>
                            <td>${escapeHtml(m.text)}</td>
                        </tr>
                    `).join('');
                }
            } catch {
                if (msgTable) msgTable.hidden = true;
                if (msgEmpty) msgEmpty.hidden = false;
            }
        }
    }

    //7. dashboard.html — Кабінет працівника
    async function initDashboardPage() {
        const staffLogin = document.getElementById('staff-login');
        if (!staffLogin) return;

        if (!currentUser || !['staff', 'admin'].includes(currentUser.role)) {
            window.location.href = 'login.html';
            return;
        }

        staffLogin.textContent = currentUser.login;
        document.getElementById('staff-role').textContent = getRoleLabel(currentUser.role);
        document.getElementById('staff-status').textContent = getStatusLabel(currentUser.status);
        document.getElementById('staff-last-login').textContent = formatDate(currentUser.last_activity);

        if (currentUser.role === 'admin') {
            document.querySelectorAll('[data-role="admin"]').forEach((el) => {
                el.hidden = false;
            });
        }

        try {
            const stats = await apiFetch('api/plants.php?action=stats');
            document.getElementById('stat-new-orders').textContent = String(stats.new_orders);
            document.getElementById('stat-low-stock').textContent = String(stats.low_stock_count);
            document.getElementById('stat-plants').textContent = String(stats.total_plants);

            const lowEmpty = document.getElementById('low-stock-empty');
            const lowTable = document.getElementById('low-stock-table');
            const lowBody = document.getElementById('low-stock-body');
            const rows = stats.low_stock || [];

            if (rows.length === 0) {
                if (lowTable) lowTable.hidden = true;
                if (lowEmpty) lowEmpty.hidden = false;
            } else {
                if (lowTable) lowTable.hidden = false;
                if (lowEmpty) lowEmpty.hidden = true;
                lowBody.innerHTML = rows.map((r) => `
                    <tr>
                        <td>${escapeHtml(r.name)}</td>
                        <td>${r.stock}</td>
                        <td><a href="staff.html" class="btn btn-small">Поповнити</a></td>
                    </tr>
                `).join('');
            }
        } catch {
            // тихо ігноруємо збій статистики
        }

        // Повідомлення для працівників
        const msgTable = document.getElementById('staff-messages-table');
        const msgEmpty = document.getElementById('staff-messages-empty');
        const msgBody = document.getElementById('staff-messages-body');
        if (msgBody) {
            try {
                const data = await apiFetch('api/auth.php?action=messages');
                const messages = data.messages || [];
                if (messages.length === 0) {
                    if (msgTable) msgTable.hidden = true;
                    if (msgEmpty) msgEmpty.hidden = false;
                } else {
                    if (msgTable) msgTable.hidden = false;
                    if (msgEmpty) msgEmpty.hidden = true;
                    msgBody.innerHTML = messages.map((m) => `
                        <tr>
                            <td>${formatDate(m.created_at)}</td>
                            <td>${escapeHtml(m.text)}</td>
                        </tr>
                    `).join('');
                }
            } catch {
                if (msgTable) msgTable.hidden = true;
                if (msgEmpty) msgEmpty.hidden = false;
            }
        }
    }

    //8. staff.html — Керування рослинами та замовленнями
    async function initStaffPage() {
        const plantForm = document.getElementById('plant-form');
        if (!plantForm) return;

        if (!currentUser || !['staff', 'admin'].includes(currentUser.role)) {
            window.location.href = 'login.html';
            return;
        }

        const msgEl = document.getElementById('message');
        const plantsBody = document.getElementById('plants-body');
        const ordersTable = document.getElementById('staff-orders-table');
        const ordersEmpty = document.getElementById('staff-orders-empty');
        const ordersBody = document.getElementById('staff-orders-body');
        const imageInput = document.getElementById('image');
        const imagePreview = document.getElementById('image-preview');
        const submitBtn = plantForm.querySelector('button[type="submit"]');

        let editingId = null;
        let plantsList = [];

        if (imageInput && imagePreview) {
            imageInput.addEventListener('change', () => {
                const file = imageInput.files && imageInput.files[0];
                if (file) {
                    imagePreview.src = URL.createObjectURL(file);
                    imagePreview.hidden = false;
                } else {
                    imagePreview.hidden = true;
                }
            });
        }

        plantForm.addEventListener('reset', () => {
            editingId = null;
            if (submitBtn) submitBtn.textContent = 'Додати рослину';
            if (imagePreview) imagePreview.hidden = true;
        });

        async function loadPlants() {
            const data = await apiFetch('api/plants.php');
            plantsList = data.plants || [];
            plantsBody.innerHTML = plantsList.map((p) => `
                <tr>
                    <td>${escapeHtml(p.name)}</td>
                    <td>${escapeHtml(p.category)}</td>
                    <td>${formatPrice(p.price)}</td>
                    <td>${p.stock}</td>
                    <td>
                        <button type="button" class="btn btn-secondary btn-small edit-plant-btn" data-id="${p.id}">Редагувати</button>
                        <button type="button" class="btn btn-danger btn-small del-plant-btn" data-id="${p.id}">Видалити</button>
                    </td>
                </tr>
            `).join('');

            plantsBody.querySelectorAll('.edit-plant-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const p = plantsList.find((x) => Number(x.id) === Number(btn.dataset.id));
                    if (!p) return;
                    editingId = p.id;
                    document.getElementById('name').value = p.name || '';
                    document.getElementById('latin').value = p.latin || '';
                    document.getElementById('category').value = p.category || '';
                    document.getElementById('price').value = p.price || '';
                    document.getElementById('stock').value = p.stock ?? 0;
                    document.getElementById('height').value = p.height || '';
                    document.getElementById('pot').value = p.pot || '';
                    document.getElementById('season').value = p.season || '';
                    document.getElementById('light').value = p.light || '';
                    document.getElementById('frost').value = p.frost ?? '';
                    document.getElementById('description').value = p.description || '';
                    if (imagePreview) {
                        if (p.image) {
                            imagePreview.src = p.image;
                            imagePreview.hidden = false;
                        } else {
                            imagePreview.src = '';
                            imagePreview.hidden = true;
                        }
                    }
                    if (submitBtn) submitBtn.textContent = 'Зберегти зміни';
                    plantForm.scrollIntoView({ behavior: 'smooth' });
                });
            });

            plantsBody.querySelectorAll('.del-plant-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    if (!confirm('Видалити цю рослину з каталогу?')) return;
                    try {
                        await apiFetch(`api/plants.php?id=${btn.dataset.id}`, { method: 'DELETE' });
                        showMessage(msgEl, 'Рослину видалено.');
                        loadPlants();
                    } catch (err) {
                        showMessage(msgEl, err.message, true);
                    }
                });
            });
        }

        plantForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData();
            if (editingId) fd.append('id', String(editingId));
            fd.append('name', document.getElementById('name').value.trim());
            fd.append('latin', document.getElementById('latin').value.trim());
            fd.append('category', document.getElementById('category').value);
            fd.append('price', document.getElementById('price').value);
            fd.append('stock', document.getElementById('stock').value);
            fd.append('height', document.getElementById('height').value.trim());
            fd.append('pot', document.getElementById('pot').value);
            fd.append('season', document.getElementById('season').value);
            fd.append('light', document.getElementById('light').value);
            fd.append('frost', document.getElementById('frost').value);
            fd.append('description', document.getElementById('description').value.trim());
            if (imageInput && imageInput.files && imageInput.files[0]) {
                fd.append('image', imageInput.files[0]);
            }

            try {
                await apiFetch('api/plants.php', { method: 'POST', body: fd });
                showMessage(msgEl, editingId ? 'Зміни збережено.' : 'Рослину додано до каталогу.');
                plantForm.reset();
                editingId = null;
                if (submitBtn) submitBtn.textContent = 'Додати рослину';
                loadPlants();
            } catch (err) {
                showMessage(msgEl, err.message, true);
            }
        });

        async function loadOrders() {
            const data = await apiFetch('api/orders.php');
            const orders = data.orders || [];
            if (orders.length === 0) {
                if (ordersTable) ordersTable.hidden = true;
                if (ordersEmpty) ordersEmpty.hidden = false;
                return;
            }
            if (ordersTable) ordersTable.hidden = false;
            if (ordersEmpty) ordersEmpty.hidden = true;

            ordersBody.innerHTML = orders.map((o) => `
                <tr>
                    <td>${o.id}</td>
                    <td>${formatDate(o.created_at)}</td>
                    <td>${escapeHtml(o.customer_name)} (${escapeHtml(o.customer_phone)})</td>
                    <td>${formatPrice(o.total)}</td>
                    <td>
                        <select class="order-status-select" data-id="${o.id}">
                            <option value="accepted" ${o.status === 'accepted' ? 'selected' : ''}>Прийняте</option>
                            <option value="shipped" ${o.status === 'shipped' ? 'selected' : ''}>Відвантажене</option>
                        </select>
                    </td>
                    <td><button type="button" class="btn btn-small save-order-btn" data-id="${o.id}">Зберегти</button></td>
                </tr>
            `).join('');

            ordersBody.querySelectorAll('.save-order-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const id = btn.dataset.id;
                    const select = ordersBody.querySelector(`.order-status-select[data-id="${id}"]`);
                    try {
                        await apiFetch('api/orders.php', {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ id: Number(id), status: select.value }),
                        });
                        btn.textContent = 'Збережено';
                        setTimeout(() => { btn.textContent = 'Зберегти'; }, 1000);
                    } catch (err) {
                        alert(err.message);
                    }
                });
            });
        }

        await Promise.all([loadPlants(), loadOrders()]);
    }

    //9. admin.html — Панель адміністратора
    async function initAdminPage() {
        const usersTable = document.getElementById('users-table');
        if (!usersTable) return;

        if (!currentUser || currentUser.role !== 'admin') {
            window.location.href = 'login.html';
            return;
        }

        const usersBody = document.getElementById('users-body');
        const usersMsg = document.getElementById('users-message');
        const createUserForm = document.getElementById('create-user-form');
        const messageForm = document.getElementById('message-form');
        const messageResult = document.getElementById('message-result');
        const messageUsersOptgroup = document.getElementById('message-users');
        const backupForm = document.getElementById('backup-form');
        const backupNowBtn = document.getElementById('backup-now');
        const backupsBody = document.getElementById('backups-body');
        const logBody = document.getElementById('log-body');

        async function loadOverview() {
            const data = await apiFetch('api/admin.php?action=overview');
            const users = data.users || [];
            const logs = data.logs || [];
            const backups = data.backups || [];
            const settings = data.backup_settings || {};

            // Користувачі
            usersBody.innerHTML = users.map((u) => {
                const isBlocked = u.status === 'blocked';
                return `
                    <tr>
                        <td>${escapeHtml(u.login)}</td>
                        <td>${getRoleLabel(u.role)}</td>
                        <td>${getStatusLabel(u.status)}</td>
                        <td>${formatDate(u.last_activity)}</td>
                        <td>
                            <button type="button" class="btn btn-secondary btn-small reset-pw-btn" data-id="${u.id}" data-login="${escapeHtml(u.login)}">Скинути пароль</button>
                            <button type="button" class="btn btn-danger btn-small toggle-block-btn" data-id="${u.id}" data-status="${isBlocked ? 'active' : 'blocked'}">${isBlocked ? 'Розблокувати' : 'Заблокувати'}</button>
                        </td>
                    </tr>
                `;
            }).join('');

            if (messageUsersOptgroup) {
                messageUsersOptgroup.innerHTML = users
                    .map((u) => `<option value="user:${escapeHtml(u.login)}">${escapeHtml(u.login)}</option>`)
                    .join('');
            }

            usersBody.querySelectorAll('.reset-pw-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const newPw = prompt(`Введіть новий пароль для ${btn.dataset.login} (мінімум 6 символів):`);
                    if (!newPw) return;
                    try {
                        await apiFetch('api/admin.php?action=reset_password', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ id: Number(btn.dataset.id), password: newPw }),
                        });
                        showMessage(usersMsg, `Пароль для ${btn.dataset.login} оновлено.`);
                        loadOverview();
                    } catch (err) {
                        showMessage(usersMsg, err.message, true);
                    }
                });
            });

            usersBody.querySelectorAll('.toggle-block-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    try {
                        await apiFetch('api/admin.php?action=toggle_block', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ id: Number(btn.dataset.id), status: btn.dataset.status }),
                        });
                        showMessage(usersMsg, 'Статус користувача оновлено.');
                        loadOverview();
                    } catch (err) {
                        showMessage(usersMsg, err.message, true);
                    }
                });
            });

            // Розклад резервних копій
            if (settings.frequency) document.getElementById('backup-frequency').value = settings.frequency;
            if (settings.time) document.getElementById('backup-time').value = settings.time;
            if (settings.keep) document.getElementById('backup-keep').value = settings.keep;

            // Таблиця копій
            backupsBody.innerHTML = backups.map((b) => `
                <tr>
                    <td>${escapeHtml(b.filename)}</td>
                    <td>${formatDate(b.created_at)}</td>
                    <td>${formatBytes(b.size_bytes)}</td>
                    <td>
                        <a class="btn btn-secondary btn-small" href="api/admin.php?action=download_backup&id=${b.id}">Завантажити</a>
                        <button type="button" class="btn btn-danger btn-small del-backup-btn" data-id="${b.id}">Видалити</button>
                    </td>
                </tr>
            `).join('');

            backupsBody.querySelectorAll('.del-backup-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    if (!confirm('Видалити цю резервну копію?')) return;
                    try {
                        await apiFetch(`api/admin.php?action=delete_backup&id=${btn.dataset.id}`, { method: 'DELETE' });
                        loadOverview();
                    } catch (err) {
                        alert(err.message);
                    }
                });
            });

            // Журнал дій
            logBody.innerHTML = logs.map((l) => `
                <tr>
                    <td>${formatDate(l.created_at)}</td>
                    <td>${escapeHtml(l.user_login)}</td>
                    <td>${escapeHtml(l.action)}</td>
                </tr>
            `).join('');
        }

        if (createUserForm) {
            createUserForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                try {
                    await apiFetch('api/admin.php?action=create_user', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            login: document.getElementById('new-user-login').value.trim(),
                            password: document.getElementById('new-user-password').value,
                            role: document.getElementById('new-user-role').value,
                        }),
                    });
                    createUserForm.reset();
                    showMessage(usersMsg, 'Акаунт створено.');
                    loadOverview();
                } catch (err) {
                    showMessage(usersMsg, err.message, true);
                }
            });
        }

        if (messageForm) {
            messageForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                try {
                    await apiFetch('api/admin.php?action=send_message', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            to: document.getElementById('message-to').value,
                            text: document.getElementById('message-text').value.trim(),
                        }),
                    });
                    messageForm.reset();
                    showMessage(messageResult, 'Повідомлення надіслано.');
                    loadOverview();
                } catch (err) {
                    showMessage(messageResult, err.message, true);
                }
            });
        }

        if (backupForm) {
            backupForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                try {
                    await apiFetch('api/admin.php?action=save_backup_settings', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            frequency: document.getElementById('backup-frequency').value,
                            time: document.getElementById('backup-time').value,
                            keep: Number(document.getElementById('backup-keep').value) || 7,
                        }),
                    });
                    alert('Розклад резервного копіювання збережено.');
                    loadOverview();
                } catch (err) {
                    alert(err.message);
                }
            });
        }

        if (backupNowBtn) {
            backupNowBtn.addEventListener('click', async () => {
                try {
                    await apiFetch('api/admin.php?action=create_backup', { method: 'POST' });
                    loadOverview();
                } catch (err) {
                    alert(err.message);
                }
            });
        }

        loadOverview();
    }

    //Точка входу
    document.addEventListener('DOMContentLoaded', async () => {
        updateCartCount();
        await loadCurrentUser();

        initCatalogPage();
        initPlantPage();
        initCartPage();
        initLoginPage();
        initRegisterPage();
        initAccountPage();
        initDashboardPage();
        initStaffPage();
        initAdminPage();
    });
})();
