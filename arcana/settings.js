let aiConnection = null;

const AI_PROVIDERS = {
  gemini: { endpoint: "https://generativelanguage.googleapis.com", model: "gemini-3.5-flash-lite" },
  anthropic: { endpoint: "https://api.anthropic.com/v1/messages", model: "claude-sonnet-4-6" },
  compatible: { endpoint: "https://api.openai.com/v1", model: "gpt-5-mini" }
};

function buildAIRequest(connection, prompt, system, jsonMode) {
  const {provider, key, model, endpoint} = connection;
  const headers = {"Content-Type": "application/json"};
  const messages = [{role: "user", content: prompt}];
  const instruction = jsonMode ? system + "\nReturn only valid JSON." : system;
  let url = endpoint;
  let payload;
  if (provider === "gemini") {
    url += "/v1beta/models/" + encodeURIComponent(model.replace(/^models\//, "")) + ":generateContent";
    headers["x-goog-api-key"] = key;
    payload = {
      contents: [{parts: [{text: prompt}]}],
      systemInstruction: {parts: [{text: instruction}]}
    };
    if (jsonMode) payload.generationConfig = {responseMimeType: "application/json"};
  } else if (provider === "anthropic") {
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    payload = {model, max_tokens: 1024, messages, system: instruction};
  } else {
    if (key) headers.Authorization = "Bearer " + key;
    if (!url.endsWith("/chat/completions")) url += "/chat/completions";
    payload = {model, messages: [{role: "system", content: instruction}, ...messages]};
  }
  return {url, headers, payload};
}

async function requestAI(connection, prompt, system, jsonMode = false) {
  const {url, headers, payload} = buildAIRequest(connection, prompt, system, jsonMode);
  const response = await fetch(url, {
    method: "POST", headers, body: JSON.stringify(payload),
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(String(response.status));
  const result = await response.json();
  const geminiParts = result.candidates?.[0]?.content?.parts;
  const text = geminiParts?.filter(part => !part.thought).map(part => part.text || "").join("")
    ?? result.content?.filter(part => part.type === "text").map(part => part.text).join("")
    ?? result.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error("empty");
  return text.trim();
}

function describeAIError(error) {
  switch (error.message) {
    case "401": case "403": return "Проверь ключ и права доступа к модели.";
    case "404": return "Модель или API-адрес не найдены.";
    case "429": return "Проверь лимит запросов и баланс у провайдера.";
    case "400": return "Проверь название модели и формат API.";
    case "empty": return "Провайдер вернул пустой ответ.";
    default: return "Подключение не удалось. Проверь адрес, сеть и CORS у провайдера.";
  }
}

function initAISettings() {
  const dialog = document.getElementById("ai-settings");
  const form = document.getElementById("ai-settings-form");
  const provider = form.elements.provider;
  const endpoint = form.elements.endpoint;
  const model = form.elements.model;
  const key = form.elements.key;
  const status = document.getElementById("ai-status");
  const open = document.getElementById("ai-settings-open");
  const remove = document.getElementById("ai-disconnect");
  const connect = document.getElementById("ai-connect");
  const endpointField = document.getElementById("ai-endpoint-field");
  let dialogVersion = 0;

  function setProviderFields(saved) {
    const preset = AI_PROVIDERS[provider.value];
    endpointField.hidden = provider.value !== "compatible";
    endpoint.required = !endpointField.hidden;
    key.required = provider.value !== "compatible";
    endpoint.value = saved?.endpoint || preset.endpoint;
    model.value = saved?.model || preset.model;
  }

  open.addEventListener("click", () => {
    dialogVersion++;
    provider.value = aiConnection?.provider || "gemini";
    setProviderFields(aiConnection);
    key.value = "";
    status.textContent = aiConnection ? "ИИ подключён в этой вкладке." : "";
    remove.hidden = !aiConnection;
    dialog.showModal();
  });
  provider.addEventListener("change", () => {
    setProviderFields();
    key.value = "";
    status.textContent = "";
  });
  remove.addEventListener("click", () => {
    aiConnection = null;
    key.value = "";
    remove.hidden = true;
    status.textContent = "ИИ отключён.";
    open.dataset.connected = "false";
  });
  dialog.addEventListener("close", () => { key.value = ""; });
  document.getElementById("ai-close").addEventListener("click", () => dialog.close());

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (connect.disabled) return;
    let target = AI_PROVIDERS[provider.value].endpoint;
    if (provider.value === "compatible") {
      try {
        const url = new URL(endpoint.value.trim());
        const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
        if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
            url.username || url.password || url.search || url.hash) throw new Error();
        target = url.href.replace(/\/+$/, "");
      } catch {
        status.textContent = "Укажи HTTPS-адрес API без логина, пароля и параметров.";
        return;
      }
    }
    const candidate = {provider: provider.value, endpoint: target, model: model.value.trim(), key: key.value.trim()};
    if (!candidate.model || (key.required && !candidate.key)) return;
    const attemptVersion = dialogVersion;
    connect.disabled = true;
    remove.disabled = true;
    provider.disabled = true;
    endpoint.disabled = true;
    model.disabled = true;
    key.disabled = true;
    status.textContent = "Проверяю подключение…";
    try {
      await requestAI(candidate, "Reply with OK.", "This is a connection test.");
      if (!dialog.open || dialogVersion !== attemptVersion) return;
      aiConnection = candidate;
      key.value = "";
      open.dataset.connected = "true";
      remove.hidden = false;
      status.textContent = "ИИ подключён в этой вкладке.";
    } catch (error) {
      if (dialog.open && dialogVersion === attemptVersion) status.textContent = describeAIError(error);
    } finally {
      connect.disabled = false;
      remove.disabled = false;
      provider.disabled = false;
      endpoint.disabled = false;
      model.disabled = false;
      key.disabled = false;
    }
  });
}

const englishUI = new Map([["[Сброс сеанса]","[Reset session]"],["▶ Озвучить снова","▶ Replay voice"],["☀ Сигнал дня","☀ Card of the day"],["♥ Линия сердца","♥ Matters of the heart"],["♥ Любовь и чувства","♥ Love and feelings"],["⚠ Где скрыт сбой?","⚠ What’s holding me back?"],["⚡ Карьера и финансы","⚡ Career and finances"],["✦ Карта-сигнал","✦ Draw a card"],["✨ История Зары","✨ Zara’s story"],["💬 Обсудить в чате","💬 Discuss in chat"],["📋 Копировать","📋 Copy"],["🔊 Голос Зары: ВКЛ","🔊 Zara’s voice: ON"],["🔇 Голос Зары: ВЫКЛ","🔇 Zara’s voice: OFF"],["🔮 Что видно в голо-сфере?","🔮 What does the sphere show?"],["🧭 Выбор пути","🧭 Choosing a path"],["1 КАРТА","1 CARD"],["1. СИГНАЛ ДНЯ","1. CARD OF THE DAY"],["2. ПОТОК ВРЕМЕНИ","2. FLOW OF TIME"],["3 КАРТЫ","3 CARDS"],["3. ВЗЛОМ СИТУАЦИИ","3. UNLOCK THE SITUATION"],["4. КВАНТОВЫЙ КРЕСТ","4. QUANTUM CROSS"],["5 КАРТ","5 CARDS"],["АКТИВНЫЙ ЗАПРОС:","CURRENT QUESTION:"],["АРКАНА — Кибер-Оракул Будущего","ARCANA — Cyber Oracle"],["АРКАНА // 2099","ARCANA // 2099"],["Архив","Archive"],["АРХИВ 78 ГРАФФИТИ-АРКАНОВ","78 GRAFFITI TAROT CARDS"],["АРХИВ СЕАНСОВ","SESSION ARCHIVE"],["Бросай квантовый куб, осмысляй каждый узел пути и слушай голос наставника","Roll the die, reflect on each tile, and hear Zara’s guidance."],["БРОСОК","ROLL"],["Быстрые запросы:","Quick questions:"],["Вне поля (выброси 6)","Roll a 6 to enter"],["ВОПРОС-ПРАКТИКА УЗЛА:","REFLECTION QUESTION:"],["ВРЕМЯ (ДЛЯ АСЦЕНДЕНТА)","BIRTH TIME (FOR THE ASCENDANT)"],["Все 78 Арканов","All 78 cards"],["Выбери карты из энергетического веера...","Choose cards from the fan…"],["ВЫБРАТЬ КАРТЫ ИЗ ВЕЕРА","CHOOSE CARDS"],["Глубокий анализ: Основа, Тень, Ресурс, Внешний мир и Итог.","A deeper look at the foundation, shadow, resources, influences, and outcome."],["Далее","Continue"],["ДАТА РОЖДЕНИЯ","DATE OF BIRTH"],["ДЕШИФРОВКА ПОТОКА ОТ ЗАРЫ","ZARA’S READING"],["Жезлы / Импульс (14)","Wands (14)"],["ЖУРНАЛ ПРОЙДЕННЫХ УЗЛОВ","JOURNEY LOG"],["Запиши честный ответ для себя и Зары...","Write your answer for yourself and Zara…"],["ЗАПРОС-НАМЕРЕНИЕ В МАТРИЦУ:","YOUR INTENTION:"],["Зара считывает резонанс граффити-арканов в голо-сфере...","Zara is reading your cards…"],["Зара у светящейся сферы в ночном мегаполисе","Zara beside a glowing sphere in a city at night"],["Звёзды и Соляр","Stars & Solar Return"],["Игра Лила","Leela"],["КАНАЛ СВЯЗИ СТАБИЛЕН // ЗАРА","CONNECTION STABLE // ZARA"],["ЗАРА СЧИТЫВАЕТ ПОТОК ВЕРОЯТНОСТЕЙ...","ZARA IS THINKING…"],["КВАНТОВАЯ МАТРИЦА «ЛИЛА» // 72 УЗЛА СОЗНАНИЯ","LEELA // 72 TILES OF CONSCIOUSNESS"],["Кибер-павильон прогнозов, звёздных карт и Матрицы Лила","Tarot, astrology, and Leela"],["Колода (78)","Deck (78)"],["Кубки / Поток (14)","Cups (14)"],["МАТРИЦА РАСКЛАДА ТАРО // УЛИЧНЫЕ ГРАФФИТИ-АРКАНЫ","TAROT SPREADS // STREET GRAFFITI DECK"],["Мгновенный авто-расклад","Quick draw"],["Мгновенный срез энергии момента и главный вектор действия.","A snapshot of the moment and a direction to explore."],["Мечи / Клинок (14)","Swords (14)"],["Нажми на любую карту, чтобы изучить её прямой и инвертированный код","Select a card to explore its upright and reversed meanings."],["НАЖМИ НА СФЕРУ","TAP THE SPHERE"],["Например: Что ждёт меня в любви и личной жизни в ближайшие три месяца? Или: На что обратить внимание в карьере?","For example, what should I focus on in my career?"],["НАСТАВЛЕНИЕ ЗАРЫ","ZARA’S GUIDANCE"],["Натал + Соляр","Birth chart + solar return"],["Начать заново","Restart"],["Новый расклад","New spread"],["Обсудить путь с Зарой →","Discuss your journey with Zara →"],["Обсудить с Зарой →","Discuss with Zara →"],["Ожидание входа в воплощение","Waiting to enter"],["ОРБИТАЛЬНАЯ НАТАЛЬНАЯ КАРТА, СОЛЯР И АРКАНЫ СУДЬБЫ","BIRTH CHART, SOLAR RETURN & TAROT"],["Осмыслить шаг с Зарой","Reflect with Zara"],["Открыть все карты","Reveal all cards"],["Отправить","Send"],["Очистить","Clear"],["Павильон Зары","Zara’s pavilion"],["Пентакли / Кредиты (14)","Pentacles (14)"],["ПРОВОДНИК: ЗАРА","GUIDE: ZARA"],["Прошлое (исток) — Настоящее (узел) — Будущее (вектор).","Past, present, and future."],["Путь ещё не начат...","Your journey hasn’t started yet…"],["Расчёт положения планет в день рождения, карта Соляра на текущий год и личные Арканы Таро","Explore your birth chart, this year’s solar return, and your personal Tarot cards."],["РЕЖИМ ЗВЁЗДНОГО КРУГА","CHART TYPE"],["С каким вопросом ты входишь в Лилу?","What question are you bringing to Leela?"],["СЕАНС С КИБЕР-ОРАКУЛОМ ЗАРОЙ","CHAT WITH ZARA"],["Сигнал принят","Signal received"],["СИНТЕЗ ЗВЁЗД И АРКАНОВ ОТ ЗАРЫ","ZARA’S ASTROLOGY & TAROT READING"],["Сканировать небо","Calculate chart"],["Сохранённые расклады в локальной памяти","Readings saved on this device"],["Спроси Зару о судьбе, картах или её памяти...","Ask Zara about your cards or her story…"],["Старшие Арканы (22)","Major Arcana (22)"],["Суть запроса — Скрытая помеха — Ключ-решение.","The situation, the hidden obstacle, and the way forward."],["Сформулируй запрос в нейро-поле, выбери схему расклада и вытяни карты из квантовой колоды","Ask a question, select a spread, and draw your cards."],["Сформулируй свой внутренний вопрос и брось квантовый куб. Чтобы войти на 1-й узел «Рождение», матрица ждёт шестёрку.","Set an intention and roll the die. A six takes you to tile 1, Birth."],["ТЕКУЩИЙ УЗЕЛ","CURRENT TILE"],["Только день рождения","Birth chart only"],["Только Соляр года","Solar return only"],["УЗЕЛ ЗАРЫ","ZARA’S TERMINAL"],["Укажи дату рождения и нажми «Сканировать небо», чтобы увидеть карту планет и личные Арканы.","Enter a birth date and calculate your chart to see your planets and Tarot cards."],["Учитывать перевёрнутые Арканы","Include reversed cards"],["Я Зара. Задай вопрос, выбери расклад или начни игру Лила.","I’m Zara. Ask a question, draw Tarot cards, or start Leela."],["Меня создала Тамара во Вьетнаме в 2026 году. Она хотела, чтобы я помогала людям находить свой путь.","Tamara created me in Vietnam in 2026 to help people find their own way."],["Что ты хочешь изменить в отношениях? Начни с того, что можешь обсудить прямо.","What would you like to change in your relationship? Start with something you can discuss openly."],["Нажми «Карта-сигнал» для одной подсказки или выбери расклад для подробного разбора.","Draw one card for a prompt, or choose a spread for a closer look."],["Сейчас я могу разобрать расклад или провести тебя через Лилу. Что выберешь?","I can read your cards or guide you through Leela. Which would you like?"],["С чего ты можешь начать сегодня?","What can you start today?"],["Какое решение ты откладываешь?","What decision have you been putting off?"],["Что из того, что тебя тревожит, ты можешь изменить?","What part of your situation can you change?"],["Ответ записан. Можно бросать кубик снова.","Answer recorded. You can roll again."],["Можно бросать кубик снова.","You can roll again."],["Подключить ИИ","Connect AI"],["Подключение ИИ","AI connection"],["Провайдер","Provider"],["Модель","Model"],["Адрес OpenAI-совместимого API","OpenAI-compatible API base URL"],["OpenAI-совместимый API","OpenAI-compatible API"],["API-ключ","API key"],["Проверить и подключить","Test and connect"],["Отключить","Disconnect"],["Закрыть","Close"],["Ключ хранится в памяти вкладки до её перезагрузки. Ключ и запросы отправляются выбранному провайдеру.","The key stays in this tab’s memory until reload. Your key and requests go to the selected provider."],["Для своего API нужен доступ из браузера (CORS). Локальный API без авторизации можно подключить без ключа.","Custom APIs must allow browser requests (CORS). An unauthenticated local API can be used without a key."],["ИИ подключён в этой вкладке.","AI is connected in this tab."],["ИИ отключён.","AI disconnected."],["Укажи HTTPS-адрес API без логина, пароля и параметров.","Enter an HTTPS API URL without credentials or query parameters."],["Проверяю подключение…","Testing connection…"],["Проверь ключ и права доступа к модели.","Check your key and model permissions."],["Модель или API-адрес не найдены.","Model or API address not found."],["Проверь лимит запросов и баланс у провайдера.","Check your provider’s rate limits and balance."],["Проверь название модели и формат API.","Check the model name and API format."],["Провайдер вернул пустой ответ.","The provider returned an empty response."],["Подключение не удалось. Проверь адрес, сеть и CORS у провайдера.","Connection failed. Check the URL, network, and provider’s CORS settings."],["Главный вектор момента","Main direction"],["Сигнал дня","Card of the Day"],["Поток времени","Flow of Time"],["Взлом ситуации","Unlock the Situation"],["Квантовый крест","Quantum Cross"],["Прошлое (Исток)","Past (Origin)"],["Настоящее (Узел)","Present (Turning Point)"],["Будущее (Вектор)","Future (Direction)"],["Суть запроса","The situation"],["Скрытая помеха","Hidden obstacle"],["Ключ-решение","Way forward"],["Основа ситуации","Foundation"],["Теневой фактор","Shadow"],["Скрытый ресурс","Hidden resource"],["Внешний мир","Outside influences"],["Вероятный итог","Likely outcome"],["Старший Аркан","Major Arcana"],["Жезлы (Импульс)","Wands"],["Кубки (Поток)","Cups"],["Мечи (Клинок)","Swords"],["Пентакли (Кредиты)","Pentacles"],["ЗАРА","ZARA"]]);
const englishMajor = ["The Fool","The Magician","The High Priestess","The Empress","The Emperor","The Hierophant","The Lovers","The Chariot","Strength","The Hermit","Wheel of Fortune","Justice","The Hanged Man","Death","Temperance","The Devil","The Tower","The Star","The Moon","The Sun","Judgement","The World"];
const englishRanks = ["Ace","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Page","Knight","Queen","King"];
const englishSuits = {wands:"Wands",cups:"Cups",swords:"Swords",pentacles:"Pentacles"};
const englishLeela = ["Birth","Maya (Illusion)","Anger","Greed","Physical Plane","Delusion","Vanity","Avarice","Sensory Plane","Purification","Diversion","Envy","Insignificance","Astral Plane","Imagination","Jealousy","Compassion","Joy","Karma","Charity","Atonement","Dharma","Heavenly Plane","Bad Company","Good Company","Sorrow","Selfless Service","Devotion","Unrighteousness","Good Tendencies","Sanctity","Balance","Scent","Taste","Purgatory","Clarity","Wisdom","Prana-loka","Apana-loka","Vyana-loka","Human Plane","Fire","Human Birth","Ignorance","Right Knowledge","Discernment","Neutrality","Solar Plane","Lunar Plane","Asceticism","Earth","Violence","Liquids","Spiritual Devotion","Egoism","First Vibrations","Gases","Radiance","Reality","Positive Intellect","Negative Intellect","Happiness","Tamas","Phenomenal Plane","Inner Space","Bliss","Cosmic Good","Cosmic Consciousness","The Absolute","Sattva Guna","Rajas Guna","Tamas Guna"];
let uiLanguage = "ru";
try { if (localStorage.getItem("arcana-language") === "en") uiLanguage = "en"; } catch (_) {}

function translateUI(text) {
  if (uiLanguage !== "en") return text;
  const trimmed = text.trim().replace(/\s+/g, " ");
  const translated = englishUI.get(trimmed) || translateGeneratedUI(trimmed);
  return translated ? text.replace(text.trim(), () => translated) : text;
}

function initLocale() {
  englishUI.set("Реклама → выбрать карты", "Watch an ad → Choose cards");
  englishUI.set("Реклама → авто-расклад", "Watch an ad → Quick draw");
  englishUI.set("Посмотреть рекламу и получить ещё карту", "Watch an ad for one more card");
  const roots = new WeakMap();
  const originals = new WeakMap();
  const attributes = ["placeholder", "title", "aria-label", "alt"];
  const button = document.getElementById("locale-toggle");
  FULL_TAROT_DECK.forEach(card => {
    const rank = Number(card.id.split("_").pop());
    const label = card.suit === "major" ? englishMajor[rank] : englishRanks[rank - 1] + " of " + englishSuits[card.suit];
    englishUI.set(card.name, label);
    englishUI.set(card.name.toUpperCase(), label.toUpperCase());
    const meaning = majorMeanings[rank];
    englishUI.set(card.upright, card.suit === "major" ? meaning[0] : minorMeanings[rank - 1][0] + " in " + suitTopics[card.suit] + ".");
    englishUI.set(card.reversed, card.suit === "major" ? meaning[1] : minorMeanings[rank - 1][1] + " in " + suitTopics[card.suit] + ".");
  });
  englishLeela.forEach((label, index) => {
    const name = LEELA_CELL_NAMES[index + 1];
    if (!englishUI.has(name)) englishUI.set(name, label);
    englishUI.set((index + 1) + ". " + name, (index + 1) + ". " + label);
  });
  for (const [tile, question] of Object.entries(leelaReflectionEnglish)) {
    englishUI.set(LEELA_QUESTIONS[tile], question);
  }
  englishUI.set("Прямой вектор:", "Upright:");
  englishUI.set("Инвертированный вектор:", "Reversed:");
  englishUI.set("Дешифровка скопирована в буфер обмена", "Reading copied.");

  function localize(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.parentElement?.closest("script, style, [data-user-text]")) return;
      const previous = originals.get(node);
      const original = previous?.last === node.data ? previous.original : node.data;
      const next = translateUI(original);
      if (!previous && next === original) return;
      originals.set(node, {original, last: next});
      if (node.data !== next) node.data = next;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches("script, style, [data-user-text]")) return;
    const values = roots.get(node) || new Map();
    attributes.forEach(name => {
      const current = node.getAttribute(name);
      if (current === null) { values.delete(name); return; }
      const previous = values.get(name);
      const original = previous?.last === current ? previous.original : current;
      const next = translateUI(original);
      values.set(name, {original, last: next});
      if (current !== next) node.setAttribute(name, next);
    });
    roots.set(node, values);
    node.childNodes.forEach(localize);
  }

  function refreshLocale() {
    document.documentElement.lang = uiLanguage;
    document.title = translateUI("АРКАНА — Кибер-Оракул Будущего");
    button.textContent = uiLanguage === "en" ? "RU" : "EN";
    button.setAttribute("aria-label", uiLanguage === "en" ? "Switch to Russian" : "Switch to English");
    localize(document.body);
  }

  button.addEventListener("click", () => {
    uiLanguage = uiLanguage === "en" ? "ru" : "en";
    try { localStorage.setItem("arcana-language", uiLanguage); } catch (_) {}
    refreshLocale();
  });
  refreshLocale();
  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "characterData" || record.type === "attributes") localize(record.target);
      else record.addedNodes.forEach(localize);
    }
  }).observe(document.body, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:attributes});
}

const majorMeanings = [
  ["A new beginning, freedom, and an open mind.", "Impulsiveness or fear of taking the first step."],
  ["Focus your will and use the tools you already have.", "Scattered attention, manipulation, or self-doubt."],
  ["Listen to your intuition. Give hidden things time to surface.", "Overlooking your instincts or keeping too much to yourself."],
  ["Creativity, care, and growth are ready to bear fruit.", "Creative stagnation, overprotectiveness, or exhaustion."],
  ["Set clear boundaries and bring structure to the situation.", "Rigidity, a struggle for control, or shaky foundations."],
  ["Seek meaning in a practice, tradition, or trusted mentor.", "Question inherited rules and find your own approach."],
  ["A meaningful bond or a choice that calls for honesty about what you value.", "Doubt, inner conflict, or a mismatch in values."],
  ["Move with purpose and bring competing forces into alignment.", "Rushing ahead or losing control of your direction."],
  ["Quiet confidence, patience, and self-control are your strength.", "Self-doubt, frustration, or depleted energy."],
  ["Take time alone to reflect and find your own answer.", "Isolation or reluctance to accept help."],
  ["Change is underway. Be ready to act when the opportunity comes.", "Delays, setbacks, or resistance to a changing cycle."],
  ["Look at the facts and take responsibility for your choices.", "Bias, unfairness, or avoidance of accountability."],
  ["Pause and look at the situation from another angle.", "An unnecessary sacrifice or a pause that has become avoidance."],
  ["Let a chapter end so something new can begin.", "Holding on to a chapter that has run its course."],
  ["Blend opposing needs and take a steady, balanced approach.", "Impatience, extremes, or loss of balance."],
  ["Notice the attachment or habit that limits your choices.", "A chance to break a habit or leave a harmful attachment."],
  ["A sudden disruption reveals what no longer holds up.", "Resisting a change or holding on to a fragile structure."],
  ["Renewal, inspiration, and a reason to hope.", "Discouragement or a loss of direction."],
  ["Trust your instincts while checking what you can verify.", "Confusion begins to lift or a fear loses its grip."],
  ["Clarity, energy, and a reason to celebrate.", "A temporary setback or expectations that have run too high."],
  ["Take stock and answer the call to begin a new chapter.", "Self-doubt or reluctance to make a decision."],
  ["A major cycle comes to completion.", "Unfinished business or a final step still to take."]
];
const minorMeanings = [
  ["A new opening", "A missed or delayed opportunity"],
  ["Choice and balance", "Indecision or imbalance"],
  ["Growth and collaboration", "Friction or a delay in progress"],
  ["Stability and a pause", "Stagnation or resistance to change"],
  ["Conflict or a test", "Recovery and reconciliation"],
  ["Recognition and support", "Delayed recognition or old patterns"],
  ["Resolve and strategy", "Uncertainty or unnecessary defensiveness"],
  ["Momentum and skill", "Restrictions or delays"],
  ["Maturity and resilience", "Fatigue and worry"],
  ["Completion and responsibility", "Overload and the need to let go"],
  ["A message or a fresh perspective", "A false start or delayed news"],
  ["Decisive movement", "Haste or impulsiveness"],
  ["Insight and quiet mastery", "Withdrawal or emotional imbalance"],
  ["Leadership and strategy", "Rigidity or misuse of authority"]
];
const suitTopics = {wands:"will and action",cups:"feelings and relationships",swords:"thought and decisions",pentacles:"work and resources"};

const leelaReflectionEnglish = {
  1:"What in your life needs a fresh start, and what first step can you take?",
  2:"What comforting illusion might be keeping you from seeing the truth?",
  3:"What or whom are you still angry with?",
  10:"What thoughts, tasks, or ties could you let go of?",
  12:"Whose success gets to you most, and what might it reveal about what you want?",
  17:"Who needs your compassion right now, including yourself?",
  20:"What can you share without expecting anything in return?",
  24:"Which surroundings or habits leave you drained?",
  27:"What would you do for a person or a cause simply because you care?",
  32:"Where is the balance between giving and receiving off?",
  36:"If fear were out of the way, what decision would be clearest?",
  44:"Where are you overlooking facts you already know?",
  45:"What recent lesson do you now know for yourself?",
  54:"What or whom are you genuinely devoted to?",
  55:"Where does pride keep you from listening or accepting help?",
  68:"Looking back on your journey, what direction do you see ahead?"
};

function translateGeneratedUI(text) {
  let match = /^([0-9IVXLCDMAQKPn]+ — )(.+)$/.exec(text);
  if (match && englishUI.has(match[2])) return match[1] + englishUI.get(match[2]);
  match = /^Узел (\d+):/.exec(text);
  if (match) {
    const tile = Number(match[1]);
    const target = /(?:к узлу|возврата к узлу) (\d+)/.exec(text);
    const route = target ? (text.includes("Луч") ? " ↑ " : " ↓ ") + target[1] + ". " + englishLeela[Number(target[1]) - 1] : "";
    return "Tile " + tile + ": " + englishLeela[tile - 1] + route;
  }
  if (text.startsWith("Выпала шестёрка!")) return "You rolled a six and entered at tile 1: Birth.";
  match = /^Выпало (\d+)/.exec(text);
  if (match) {
    const roll = match[1];
    if (text.includes("нужна шестёрка")) return "You rolled " + roll + ". Roll a six to enter the board.";
    if (text.includes("ждёшь точного числа")) return "You rolled " + roll + ". An exact roll is needed to stay within the board.";
    if (text.includes("Ты достиг 68-го")) return "You reached tile 68: Cosmic Consciousness. Your journey is complete.";
    const landed = /Сейчас ты находишься на узле (\d+)/.exec(text);
    if (landed) {
      const tile = Number(landed[1]);
      return "You rolled " + roll + " and reached tile " + tile + ": " + englishLeela[tile - 1] + ".";
    }
  }
  match = /^Как энергия узла «(.+)» проявляется прямо сейчас в твоём запросе «(.*)»\?$/.exec(text);
  if (match) return "How does “" + (englishUI.get(match[1]) || match[1]) + "” relate to your intention, “" + match[2] + "”?";
  return null;
}
