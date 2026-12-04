# Sunny Studio — обзор для работы с Claude Sonnet

Состояние на 4 декабря 2026 года, коммит `baf896e` ветки `feature/wavespeed-provider` репозитория `kayratakhmedov/AlwaysSunnyCOPILOT`.

Sunny Studio — закрытая облачная студия. Она сама превращает тему в два вертикальных мультфильма: русский и узбекский. Человек выбирает сюжет и утверждает раскадровку, всё остальное делают модели: фактчек, сценарий, озвучка, кадры, анимация, звук, монтаж и проверки. Главная задача сейчас — стабильное качество движения, рук и лиц без оплаты переделок.

Код и конфиги лежат рядом отдельными документами (список в конце).

---

## 1. Цель и концепция

**Продукт.** Бренд «В Узбекистане всё солнечно». Короткие вертикальные мультфильмы о современном Узбекистане:
- формат 9:16, 1080×1920;
- стандартный выпуск 40–60 с, пилот 10–15 с;
- две версии, русская и узбекская, у каждой своя озвучка и субтитры;
- источники фактов и себестоимость прикладываются к выпуску.

**Аудитория и подача.** Аудитории: молодёжь, взрослые, старшее поколение. Подачи: обучающая, эмоциональная, юмористическая, интригующая, смелая, документальная или «авто». Тон студии — без нравоучений, живая разговорная речь.

**Как работает владелец.** С телефона он вводит тему и мысль, которую зритель должен вынести. Затем:
1. выбирает один из трёх сюжетов;
2. утверждает раскадровку — только после этого тратятся деньги на клипы.

Сценарий владельцу показывается, только если сценаристы и критик не сошлись за три круга. Цель — максимум автономии: решения и исправления принимает сама система, а деньги не тратятся на заведомый брак.

**Герои.** 14 постоянных персонажей с утверждёнными 2D-портретами (`cast/references/*.png`) и карточками (`cast/cards/*.json`). Эпизодических персонажей сценаристы добавляют по необходимости, их портреты рисуются один раз. Есть 6 утверждённых листов стиля (`style/*.png`): двор, базар, ведущие, учёба, работа, семья.

**Два стиля** (`server/look.ts`, стиль принадлежит заказу):
- **2D, рисованный** — основной. Владелец сравнивает его с «Gravity Falls»: контур, плоские насыщенные цвета, двухтоновые тени.
- **3D** — владелец заказывал «ультра-супер-пупер реализм». Сейчас выходит мультфильм в духе Pixar (причины в разделе 5).

**Стек.**
- Node.js и TypeScript. Сервер Express (`server.ts`), интерфейс React и Vite.
- Заказы хранятся в `data/orders.json`, журнал трат WaveSpeed — в `data/wavespeed-ledger.json`.
- Монтаж и звук — локальный ffmpeg.
- Платные сервисы: WaveSpeed (картинки, видео, звук) и Anthropic (все «думающие» роли).
- Gemini: озвучка по бесплатной квоте и прослушивание звука.
- Без ключа WaveSpeed работает бесплатный запасной путь через Hugging Face Spaces (ZeroGPU, `server/gradioSpaces.ts`).

---

## 2. Архитектура конвейера

Заказ проходит статусы:

`queued → fact_checking → scripting → concepts_ready → scripting → (script_ready) → voicing → visual_generating → storyboard_ready → visual_generating → rendering → auditing → completed`

Паузы для владельца: `concepts_ready`, `script_ready`, `storyboard_ready`, `waiting_visual_review`. При исчерпанной квоте заказ встаёт в `waiting_quota`. Дирижёр — `runOrderFromCheckpoint` в `server/orderStore.ts`. После перезапуска он продолжает с последнего сохранённого шага и ничего не оплачивает дважды: у каждого платного задания свой ключ резервирования в журнале.

### Порядок вызовов

| # | Шаг | Модель / сервис | Что на входе → что на выходе | Где в коде |
|---|---|---|---|---|
| 1 | Фактчек | Claude Haiku 5.5 + веб-поиск `web_search_20250305` (до 5 запросов). Запасной вариант: Gemini + Google Search, на текущем ключе отвечает 429 | тема, тезисы → факты с URL; без цитаты строка помечается «НЕ ПРОВЕРЕНО» | `geminiPipeline.ts` `factCheckTopic` |
| 2 | Сюжеты | Claude, комната сценаристов | факты + «студийная библия» (стандарт, 14 карточек, тон, правила) → 4 сюжета → критик по 7 критериям → слабые переписываются один раз → 3 лучших владельцу | `writersRoom.ts` `generatePitches` |
| 3 | Сценарий | Claude: сценарист и критик | выбранный сюжет → покадровый сценарий: реплики RU/UZ, `shotPlan` по-английски, карты мест, эпизодические персонажи, звуки. Критик оценивает по двум осям (содержание и исполнимость), до трёх кругов. Автопроверки: рискованные действия, реквизит, английские поля, доля речи ≥ 40 %, длина реплик, канцелярит и нотации | `writersRoom.ts` `generateScriptAndCast` |
| 4 | Озвучка | Gemini TTS `gemini-3.8-flash-lite-tts`, голоса Zephyr / Kore / Puck / Charon / Fenrir | реплика + стиль голоса в `speechMetadata.style` → WAV RU и UZ. Длина плана равна самому длинному голосу. Страж темпа переозвучивает слишком длинную запись | `geminiPipeline.ts` `synthesizeSceneSpeech`, `orderStore.ts` `keepSpeechInPace` |
| 5 | Подготовка кадров | WaveSpeed `google/nano-banana-2.1/edit` (до 14 входных картинок) | портреты эпизодических людей; в 3D — 3D-двойники портретов и мест с проверкой сходства Claude; лист роста (все герои в одном масштабе) | `orderStore.ts` `generateWaveSpeedVisualsInLook`, `ensureLookAssetsInLook` |
| 6 | Место | Nano Banana 2.1 + Claude + ffmpeg | пустая локация (образец стиля без людей) → мастер-кадр (лист роста + пустая локация + лист палитры + портреты) → проверка Claude (места, размеры, люди) и проверка яркости ffmpeg (темнее 95/255 — перерисовка) | `inspectMasterFrame`, `measureImageTone` |
| 7 | Начальный кадр каждого плана | Nano Banana 2.1 + Claude | непрерывный план продолжает предыдущий; новый вырезается из мастер-кадра с портретами; reframe — новый ракурс того же момента → проверка кадра Claude → одна автоперерисовка → пауза | `visualStyle.ts` `buildShotFromMasterPrompt`, `geminiPipeline.ts` `inspectKeyframe` |
| 8 | Конечный кадр | Nano Banana 2.1 + Claude | только когда план требует позы или состояния предмета (`needsEndFrame`) → проверка | `buildEndKeyframePrompt` |
| 9 | Режиссёр анимации | Claude Haiku 5.5 | смотрит на нарисованные кадры → задание видеомодели: 40–80 английских слов, только движение | `animationDirector.ts` |
| 10 | Проверка раскадровки | Claude | вся последовательность кадров с репликами → замечания делятся на блокирующие и косметические → названные кадры перерисовываются один раз → владелец утверждает | `reviewStoryboard`, `storyboardGate` |
| 11 | Клипы | WaveSpeed `pruna-ai/p-video-2-pro/reference-to-video`, 768p, режим cost | начальный кадр, конечный (если есть), мастер-кадр, портреты (до 7) → клип не короче 5 с. Три дубля на план с действием или речью, один — на неподвижный. Непрерывный план стартует с реального последнего показанного кадра предыдущего клипа | `waveSpeed.ts`, `orderStore.ts` |
| 12 | Отбор дублей | Claude Haiku 5.5 | 8–12 кадров каждого дубля → 7 проверок → лучший дубль и лучший отрезок. Годных нет — пауза | `geminiPipeline.ts` `judgeTakes` |
| 13 | Монтаж | ffmpeg | общий видеоряд 1080×1920 из выбранных отрезков (скорость ±15 %), субтитры ASS/SRT, две языковые дорожки | `videoRenderer.ts` |
| 14 | Звук | библиотека `sound/library`; ElevenLabs `sound-effects-v3`; Sonilo `video-to-sfx` + Seed Audio 1.5 (разделение); музыка ACE-Step 1.5, запасная Sonilo text-to-music; «музыкант» — Claude; прослушивание — Gemini | звуки по тегам сценария; недостающие генерируются один раз в библиотеку; шумы по видеоряду очищаются от голосов; музыка только инструментальная (дутар, дойра, най…); итог около −16 LUFS | `soundDesign.ts`, `musicDirector.ts` |
| 15 | Аудит | Claude | кадры готового экспорта (начало, середина, конец каждого плана), факты, узбекская речь, параметры MP4 → `completed`. Узбекский текст ждёт проверки носителем (`uzReview`) | `runAuditSafely` |

**Сквозные механизмы.**
- **Английский шлюз** (`promptLanguage.ts` `englishModelInput`). Каждое платное задание WaveSpeed проходит через него до запроса цены. Кириллицу один раз переводит Haiku. Если перевести нечем, задание не отправляется.
- **Жёсткий лимит трат** (`waveSpeed.ts`). Журнал общий для всех заказов. Бюджет и потолок числа заданий каждого вида проверяются до оплаты. По умолчанию $0.23 и 3 видео; максимум $20 и 100 видео.
- **Роли Claude** (`llm.ts`). Все роли на `claude-haiku-5-5` с effort high. Любую роль можно вернуть на `claude-sonnet-5-5` через `CLAUDE_THINKING_MODEL_<РОЛЬ>`. Ответы — строгий JSON по схеме. «Студийная библия» кэшируется первым системным блоком.
- **Журнал брака** (`data/defect-journal.json`). Всё, что забраковали проверки, попадает в библию сценаристов следующих выпусков.

---

## 3. Ключевые промпты и стилевые описания

Все задания картинкам и видео пишутся по-английски. У Nano Banana и Pruna нет поля negative prompt, поэтому список «чего избегать» добавляется последней фразой («Avoid: …»).

### 3.1. Стиль 2D (`visualStyle.ts`)

```text
Modern Uzbekistan 2D hand-drawn animation illustration as in the studio's approved sheets: bright, clean and colourful, natural human proportions, confident dark warm-brown ink outlines, flat saturated colours with crisp two-tone cel shading, vivid complementary accents (teal, pomegranate red, saffron orange, sky blue, leaf green), strong ikat and textile patterns, faint paper texture, high-key lighting with well-lit faces, characters clearly separated from the background, grounded contact shadows. Never dim, murky, hazy or brownish-monochrome.
```

Негатив кадра 2D:

```text
frames, borders, split panels, polaroid border, card mat, collage, duplicate people, extra limbs, extra fingers, deformed hands, text, subtitles, watermark, signature, artist name, filename, logo, photorealistic 3D, anime chibi, dim, dark underexposed, murky, muddy brown palette, sepia monochrome, desaturated, washed out, haze
```

Негатив движения 2D:

```text
dull colours, grey gloomy picture, overexposed, blurry details, subtitles, watermark, signature, border, picture frame, extra fingers, badly drawn hands, deformed face, cluttered background, characters changing shape, 3D render, photorealistic, static image, frozen pose, only lips moving, only blinking, talking head, slow motion, morphing prop, extra people, camera zoom only
```

### 3.2. Стиль 3D (`look.ts`) — источник «пиксаровости»

```text
Ultra-realistic 3D animated feature film still: physically based rendering, true-to-life skin with fine natural texture, real cotton, silk ikat, velvet and wool with visible weave, worn wood, painted plaster and packed earth, soft global illumination, warm natural sunlight with soft shadows and contact shadows, gentle cinematic depth of field, natural human proportions, expressive natural faces with clear bright eyes. Bright, clean and colourful Uzbek palette (teal, pomegranate red, saffron orange, sky blue, leaf green), well-lit faces, characters clearly separated from the background. Never dim, murky, hazy or desaturated.
```

3D-портрет делается из 2D-портрета (`buildPortrait3dPrompt`):

```text
Re-create exactly this person as a character of an ultra-realistic 3D animated feature film: the same age, face shape, eyes, eyebrows, nose, smile, skin tone and hairstyle; the same clothes with the same colours and patterns; the same shoes and the same object in the hands; the same pose and the same full-body framing. Anyone who knows the drawn character recognises him at once: keep the proportions of the face and the signature details (moustache, headwear, hair, garment pattern) exactly, only the rendering changes.
```

3D-кадр раскадровки — это перерисовка 2D-кадра один к одному (`buildRestyleFramePrompt`): «Re-render exactly this frame as a frame of an ultra-realistic 3D animated feature film: the same camera position, framing and lens, the same people in the same places, sizes, poses, gestures, gaze directions and facial expressions…».

Негатив кадра 3D:

```text
frames, borders, split panels, polaroid border, collage, duplicate people, extra limbs, extra fingers, deformed hands, text, subtitles, watermark, signature, logo, 2D drawing, flat colours, cel shading, ink outlines, line art, sketch, painting, paper texture, anime, chibi, plastic skin, waxy skin, doll face, dead eyes, cross-eyed, dim, dark underexposed, murky, desaturated, washed out, haze
```

Негатив движения 3D:

```text
dull colours, grey gloomy picture, overexposed, blurry details, subtitles, watermark, signature, border, picture frame, extra fingers, badly formed hands, deformed face, distorted eyes, plastic skin, cluttered background, characters changing shape, 2D drawing, cel shading, ink outlines, static image, frozen pose, only lips moving, only blinking, talking head, slow motion, morphing prop, extra people, camera zoom only
```

### 3.3. Описания героев для моделей (`visualStyle.ts` `HERO_LOOK_EN`, голоса — `cast.ts`)

Предмет из портрета не входит в одежду. Он появляется в кадре, только если его называет план, а иначе в задании прямо сказано, что его нет (`describePortraitPropsLeftOut`).

| ID | Имя (RU / UZ) | Роль для модели | Внешность для модели | Предмет на портрете | Голос Gemini | Стиль голоса |
|---|---|---|---|---|---|---|
| MASHA | Маша / Masha | host of the Russian channel | wheat-blonde bob haircut, subtle freckles, teal-green dress with a large bold Uzbek ikat pattern, dark trousers | a small notebook | Zephyr | bright, focused young woman; quick curious questions with a tiny pause before the last word |
| MADINA | Мадина / Madina | host of the Uzbek channel | long dark braided hair, expressive eyebrows, pomegranate-red striped chapan robe worn over a light dress | — | Kore | warm mid-range woman's voice; soft starts, calm and unhurried |
| P01 | Зилола / Zilola | 16-year-old schoolgirl | two dark braids, plum tunic with a small print, straight dark trousers | a black backpack | Zephyr | quiet 16-year-old girl; short careful phrases, never shouts |
| P02 | Бехруз / Behruz | 17-year-old schoolboy of sturdy build | dark skullcap, light collared shirt with rolled-up sleeves | sheets of drawings | Puck | lively 17-year-old boy; mid-range, speeds up when sure of himself |
| P03 | Нилуфар / Nilufar | 21-year-old design student | thin round glasses, low bun, long dress of colourful adras silk | sketchbooks | Kore | clear mid-range voice of a 21-year-old woman; precise, a little brisk |
| P04 | Камол / Kamol | 23-year-old university student, tall | short dark hair, light striped chapan over a T-shirt | a blue shoulder bag | Puck | open ringing voice of a 23-year-old man; energetic, often starts with the verb |
| P05 | Дилрабо / Dilrabo | 29-year-old seamstress | dark hair gathered low, blue dress with a small floral print, terracotta apron | scissors and threads | Kore | warm quiet voice of a 29-year-old woman; measured short instructions |
| P06 | Сардор / Sardor | 35-year-old literature teacher | rectangular glasses, side parting, olive sleeveless nimcha vest over a light shirt | a small dark notebook | Charon | soft baritone of a 35-year-old man; crisp word endings, one thought per phrase |
| P07 | Муборак / Muborak | 43-year-old shopkeeper | crimson adras dress, burgundy lozim trousers, hair gathered at the back of the head | a folded newspaper | Kore | full chesty voice of a 43-year-old woman; energetic start, firm ending |
| P08 | Рустам / Rustam | 51-year-old carpenter | dark skullcap, grey in his stubble, short quilted button-up work jacket | a yellow tape measure | Fenrir | low dry voice of a 51-year-old man; few words, deadpan humour |
| P09 | Саодат / Saodat | 68-year-old retired kindergarten teacher | floral headscarf, grey temples, velvet nimcha vest, floral dress | a wicker basket | Kore | warm low voice of a 68-year-old woman with a lively chuckle; natural pace, not slow |
| P10 | Анвар / Anvar | 70-year-old retired bus driver | silver moustache, dark square skullcap, long striped chapan with a green sash | a folded newspaper | Charon | even, quiet, precise voice of a 70-year-old man; natural pace, no drawn-out vowels |
| P11 | Малика / Malika | 9-year-old schoolgirl | two short braids with orange hair ties, coral adras tunic, blue lozim trousers, red sneakers | — | Zephyr | clear voice of a 9-year-old girl; short playful commands, natural, not babyish |
| P12 | Азиз / Aziz | 10-year-old schoolboy | tousled dark hair, light yaktak shirt with dark trim, blue trousers | a painted spinning top on a string | Puck | quick lively voice of a 10-year-old boy; fast questions, natural, not babyish |

Голос получает к стилю приписку `everyday Russian/Uzbek, as people talk, not as they read`. Ремарка реплики добавляется как `; this line: <ремарка>`. В одном выпуске у каждого говорящего свой голос: свободный голос того же пола и возраста.

### 3.4. Кадр (`visualStyle.ts`)

Задание кадра собирается из целых предложений:
- стиль;
- правило людей: «Exactly N people are in the frame: … Nobody else: no children, no background figures, no partial faces at the edges»;
- крупность, например «medium close-up from the chest up. The hands, the tool and the prop are large in the lower half of the frame; legs and feet are NOT visible»;
- поза и выражение (`expressionStart/End`), руки и предметы (`handsAndProps`, `propsInFrame`, `propStartState/EndState`), касание инструмента (`toolContact`);
- свет: всегда светло, даже вечером;
- роли входных картинок по порядку: мастер-кадр, портреты, предыдущий момент;
- предметы с портретов, которых нет в плане.

Для кадра из мастер-кадра: «Must be clearly visible: X. Nobody else is in this frame: place the camera so that anyone else of the scene stays outside it — not even a shoulder, a knee or a sleeve at the edge».

### 3.5. Задание видеомодели

**Основной путь — режиссёр анимации** (`animationDirector.ts`, Claude Haiku). Он видит кадр и план и получает правила (цитата):

```text
- По-английски, 40–80 слов, одним абзацем, в настоящем времени.
- Только движение и изменение во времени: кто двигается, как, в каком порядке, примерно к какой секунде; камера; лёгкое движение фона. Внешность, одежду, комнату, свет и стиль не описывай — они уже на картинке.
- Одно главное действие. Остальные в кадре реагируют спокойно: слушают, смотрят, дышат.
- Пиши, что происходит, а не чего не должно быть: без слов no, not, never, without, avoid и без списков запретов. Вместо «ноги не скользят» — «each step plants firmly on the ground».
- Естественная механика тела: вставание — наклон вперёд, упор руками, выпрямление на месте; ходьба — шаги вперёд по направлению взгляда; присесть — сгибая колени.
- Речь: если герой говорит в кадре, он обращается к собеседнику, рот двигается естественно в такт словам; слушающий слушает с закрытым ртом. Реплика за кадром — все молчат с сомкнутыми губами.
- План общий, лица маленькие: играй телом и поворотом головы, без игры глазами и бровями. / Лицо: смена выражения постепенная, в середине клипа; глаза открыты и смотрят туда, куда смотрит герой по плану.
```

Ответ с кириллицей, неверной длины или с запретами отправляется на вторую попытку, затем берётся шаблон студии. Код добавляет к ответу только порядок картинок-образцов.

**Шаблон студии** (`buildWanMotionPrompt`) — запасной путь. Ключевые фразы:

```text
2D hand-drawn cartoon animation with clear, deliberate acting; every movement must read on a phone screen.
<Hero> performs on camera, in this order: <motionBeats>.
Cause and effect: new paint or marks appear only at the point where the tool tip touches the prop …
The motion ends exactly on the last frame: <propEndState>. The last second holds the final pose and expression almost still, so the cut to the next shot is invisible.
No sudden jumps: hands, body and props move continuously between positions, never pop from one place to another.
Hands and the prop stay inside the frame; the prop keeps its shape; the visible result stays on screen after it appears.
Reference images in order: 1 — the master shot of this room …; 2 — <Hero>: keep this exact face, hair, outfit and body proportions.
Keep the exact colours, brightness and line style of the keyframes for the whole shot: no darkening, no colour grading, no haze.
```

### 3.6. Судья дублей (`geminiPipeline.ts` `judgeTakes`)

Роль: «Ты супервайзер анимации и монтажёр. Смотришь дубли покадрово, строго бракуешь то, что заметит зритель». Каждый дубль получает семь отметок:

| Флаг | Что проверяется |
|---|---|
| bodyOk | ноги не скользят, никто не едет назад «лунной походкой», не всплывает и не проваливается при вставании и посадке, суставы гнутся правильно |
| handsOk | пальцы целые, предмет не прилипает, не двоится, не возникает и не исчезает сам, след только под инструментом |
| facesOk | глаза не плывут, не косят, не тают; черты не меняются |
| speakerOk | рот двигается только у того, кто говорит по плану |
| identityOk | те же люди, никто лишний, размеры не меняются |
| styleOk | стиль держится весь клип (2D не становится 3D; в 3D кожа не пластиковая) |
| smoothOk | нет рывков и телепортации между соседними кадрами |

На выходе: `usable`, `score` 0–10, дефекты с временем кадра, лучший дубль и начало отрезка для экрана, `fixEn` — указание для переделки по-английски.

### 3.7. Проверка раскадровки

Блокирующие замечания:
- человек пропал или появился;
- в кадре лишний человек, даже у края;
- герой не узнаётся;
- ключевой предмет пропал, раздвоился или неясен;
- скачок размера.

Всё остальное — косметика. Автоперерисовка и шаг исправления трогают только блокирующие замечания.

---

## 4. Бюджет и стоимость

### Цены (из кода студии, декабрь 2026)

| Сервис | Модель | Цена |
|---|---|---|
| Кадр | Nano Banana 2.1 edit | $0.0396 за изображение |
| Кадр (запасные) | Seedream 5.5 edit / Qwen Image Edit 2511 | $0.034 / $0.02 |
| Клип | Pruna P-Video-2 Pro 768p, режим cost | $0.025 за секунду + $0.005 за входное изображение (режим speed: $0.035 и $0.01) |
| Клип (запасные) | Seedance 1.5 Pro fast / Vidu Q2 Pro / Wan 2.2 / Kling 3.0 std | $0.10 / $0.08 / $0.05–0.15 / $0.42 за 5 с |
| Шумы по видео | Sonilo video-to-sfx | $0.009 за секунду |
| Очистка от голосов | Seed Audio 1.5 separate | $0.006 за секунду |
| Звук в библиотеку | ElevenLabs sound-effects-v3 | около $0.004 за звук, фон места $0.04 (один раз навсегда) |
| Музыка | ACE-Step 1.5 | $0.0003 за секунду (20 с — $0.006) |
| Роли Claude | Haiku 5.5 / Sonnet 5.5 | $0.10 / $0.50 за 1 млн токенов (свыше 100 тыс. токенов — $0.50 / $2.50) / $2 / $10; поиск $0.01 за запрос |
| Озвучка, прослушивание | Gemini TTS / Gemini | бесплатная квота |

**Формула клипа** (`estimateSceneClipUsd`): `0.025 × секунды клипа + 0.005 × (портреты + начальный кадр + конечный кадр + голос)`. Пример: план 5 с с двумя героями и конечным кадром стоит $0.145 за дубль, а три дубля — $0.435.

### Фактические траты

| Дата | Прогон | WaveSpeed | Claude | Итог |
|---|---|---|---|---|
| 2026-12-03 | Дуэль 2D/3D «Щёлк»: 4 плана, ~14–16 с, два стиля | $7.05 | ≈ $0.18 | раскадровка $0.89, переделки кадров ≈ $0.48, неудачная видеопопытка с ремаркой в голосе $2.10, чистый видео-шаг $3.59 (24 клипа $3.54 — по $1.77 на стиль) |
| 2026-12-03 | Живая проверка Pruna + Sonilo + ACE-Step | $0.39 | — | клип Pruna 5 с: $0.15 без голоса, $0.1575 с голосом |
| 2026-12-01 | «Первая пиала», 10 планов, 50 с, роли на Sonnet | $3.20 | $2.17 | производство $3.74 при смете $2.91 |
| 2026-12-01 | Пилот «Пиала», 3 плана, 12 с | $0.85 | — | без брака было бы ≈ $0.49 |

**Ориентир на сегодня.** Чистая сцена 2D из 4 планов (~14 с) с тремя дублями на план стоит около $2.3–2.5. Это примерно $10 за минуту готового ролика. Около 70 % суммы — дубли клипов. Claude на Haiku стоит центы за выпуск, на Sonnet — около $2 за выпуск. Годных дублей сейчас половина, поэтому три дубля на план нужны.

**Лимиты.** `WAVESPEED_BUDGET_USD` (по умолчанию $0.23, максимум $20) и `WAVESPEED_MAX_*_CALLS` — накопительные на весь журнал. Тестовые шаги ставят лимит «уже удержано + смета шага».

---

## 5. Проблемы, примеры и что уже пробовали

Цифры по «Щёлк»: годных дублей 6 из 12 в каждом стиле.

### 5.1. Глаза и лица

| Пример | Причина / что найдено | Что пробовали | Статус |
|---|---|---|---|
| «Щёлк» 2D, план 4, дубль 2: «2,4–3,0 с: лицо искажается, глаза и рот плывут» | видеомодель на повороте и наклоне | три дубля и судья (`facesOk`); выражение меняется постепенно в середине клипа, последняя секунда держится | брак отсеивается, но не предотвращается |
| «Щёлк» 3D, план 2, дубль 2: «черты лица и пропорции головы заметно отличаются от дубля 1»; дубль 1: «взгляд в камеру, а не влево вверх» | Pruna плохо держит лицо и направление взгляда | портреты героев во входе Pruna (до 7); указание режиссёру «глаза смотрят туда, куда по плану» | частично |
| «Щёлк» 2D, раскадровка: «Лицо Азиза старше и вытянутее, чем на листе роста» | модель картинок «взрослит» ребёнка | лист роста как эталон; проверка кадра против листа; перерисовка с причиной | работает |
| «Щёлк» 3D, раскадровка: «дед с широко раскрытыми глазами и открытым ртом — читается как испуг, а не смех» | выражение задано словами, модель утрирует | поля `expressionStart/End`, цепочка эмоций между планами | частично |
| «Первая пиала»: случайные эмоции на кадрах начала и конца, лицо «дёргается» в последних кадрах | эмоция нигде не задавалась | `expressionStart/End`, начало плана наследует конец предыдущего, смена в середине клипа | исправлено |
| Ранний шаблон «Subtle, natural 2D animation»: только моргание и шевеление губ | слова о «бережности» перевешивали действие | действие по фазам (`motionBeats`), запрет «only blinking, talking head» в негативе | исправлено |
| 3D выходит как Pixar: крупные глаза, упрощённые лица | «animated feature film» в задании; пропорции копируются с рисунка; перерисовка 2D-кадров один к одному; мультипликационный свет | — | **открыто**: предложено переписать 3D как кадр игрового фильма и считать сходство по приметам, а не по пропорциям; проба двух портретов ≈ $0.20 |

### 5.2. Руки и предметы

| Пример | Причина / что найдено | Что пробовали | Статус |
|---|---|---|---|
| Пилот «Пиала»: Qwen Image Edit 0 из 4 — вместо пиалы и кисти миска с синей краской | слабая модель картинок для постановки «рука + инструмент + предмет» | переход на Nano Banana 2.1 (прошла с первой попытки); поле `handsAndProps`; точная крупность | исправлено |
| Краска появлялась раньше кисти, узор «проявлялся» | конечный кадр рисовал результат, кисть в стороне | `toolContact`: след ровно под кончиком; фраза «Cause and effect» в задании; проверка конечного кадра | исправлено |
| «Щёлк»: газета Анвара из портрета гуляла по кадрам — в руках, за поясом, на сиденье (больше 10 замечаний раскадровки) | картинка портрета сильнее мягкой фразы | `describePortraitPropsLeftOut`: прямо сказано, что предмета в кадре нет; в 3D предметы только из 2D-кадра | исправлено |
| «Щёлк» 3D, план 1, дубль 2: «второй волчок появляется в руке старика» | двоение предмета | `handsOk`; «the prop keeps its shape» | брак отсеивается |
| «Щёлк» 2D, план 2, дубль 3: «шнур пропадает из руки и снова появляется»; 3D, планы 2 и 3: «рука неестественно вытянута до края кадра» | тонкие гибкие предметы и вытянутые конечности | три дубля и судья | брак отсеивается |
| «Щёлк», план 3 (бросок волчка), оба стиля: 0 из 3 — «шнур становится жёстким стержнем», «волчок появляется у земли без броска» | быстрый бросок предмета на шнуре видеомодель не рисует | дубли и `--accept-paused` (в выпуск ушёл лучший из брака) | **открыто**: прятать бросок склейкой (замах → склейка → волчок уже крутится) |
| «Первая пиала», план 10: «пиала пропадает со стола и перескакивает без руки», «лепёшка скачет» | предметы без руки «живут своей жизнью» | список ограничений модели в библии сценаристов (еда, разрывание, письмо, текст, рука из-за края, пар, мелкие предметы); автопроверка рискованных действий | частично |
| Щелчок запястьем «читается слабо» (оба стиля, план 1) | мелкий жест на среднем плане | — | открыто: крупнее план на руку или заменить жест |

### 5.3. Движение тела и стыки

| Пример | Причина / что найдено | Что пробовали | Статус |
|---|---|---|---|
| «Лунная походка»: герой скользит назад вместо вставания (тест 2026-12-03) | навязанный конечный кадр; задание описывало картинку и запреты | конечный кадр только по необходимости; режиссёр анимации с механикой тела; `bodyOk` | исправлено в отборе |
| «Первая пиала»: люди исчезают, телепортируются, становятся великанами | каждый план рисовался отдельно, без знания, кто где сидит | карта сцены → мастер-кадр с героями на местах → кадры вырезаются из него; лист роста; проверка размеров | работает (в «Щёлк» размеры держатся) |
| «Щёлк» 3D, план 3: «Азиз резко смещается и меняет масштаб»; 2D, план 4, дубль 2: «тело сдвигается вбок при наклоне» | видеомодель | дубли и судья (`smoothOk`, `identityOk`) | брак отсеивается |
| Резкие стыки в пилоте | клип 5,17 с обрезался до плана 4 с — терялся конец движения | план не короче клипа, затем короткие отрезки: следующий план стартует с реального последнего показанного кадра | исправлено |
| Монтаж растягивал клип в 0,75–1,75 раза и замораживал кадр | — | скорость ±15 % | исправлено |
| «Щёлк» 2D, план 3: все три клипа забракованы за Анвара у края кадра | проверка кадра пропускала частично видимого человека, а проверка клипа браковала | одно правило: в кадре только люди плана, даже плечо у края — лишний | исправлено |
| Фон плавает: «красная скамья появляется и исчезает» (3D план 3), другие двери в 2D плане 4 | видеомодель | мастер-кадр во входе Pruna | открыто |

### 5.4. Речь и губы

| Пример | Что пробовали | Статус |
|---|---|---|
| Pruna без записи голоса: рот открывается на 3,9–4,4 с, уже после реплики (3,0–3,8 с), и модель «лепечет» | запись реплики во вход Pruna (`PRUNA_VOICE_REF=on`): время совпало, но на среднем плане губы почти не двигаются; проверка была нечестной (план задуман как реплика за кадром) | выключено до честной проверки; отдельная модель губ отложена (Pruna Lipsync / Sync 1.9 ≈ $0.025/с) |
| MMAudio превращал движение губ в выдуманную «китайскую» речь на фоне | MMAudio выключен; шумы по видео проходят очистку от голосов, Gemini слушает результат | исправлено |
| Gemini TTS читал вслух английскую ремарку: планы выросли до 11 с, видеопопытка заплатила $2.10 за 9 клипов по 9–12 с вместо 5 с | ремарка перенесена в `speechMetadata.style`; страж темпа; бесплатный шаг переозвучки | исправлено |
| У разных героев один голос: в узбекской версии диалог звучал как монолог | у каждого говорящего свой голос в выпуске | исправлено |

### 5.5. Процесс и деньги

- **Критик раскадровки не сходился.** На каждой перерисовке находил новые мелочи. Решение — блокирующие и косметические замечания.
- **Русский текст попадал в платные задания** (5 клипов, 4 кадра). Решение — английский шлюз перед оплатой.
- **Смета видео занизила шаг на $0.25.** Она считала по сценарию, а не по голосам, и пропускала конечный кадр. Решение — одна функция сметы для заказа и дуэли, сверено с журналом до цента.
- **Тусклые кадры** (яркость ≈ 80 против ≈ 160 у листов). Решение — стиль переписан по листам, лист палитры подаётся во вход, бесплатная проверка яркости.

---

## 6. Документы с кодом и конфигами

Каждый файл лежит отдельным документом `code--<путь>.md` или `config--<путь>.md`. Это полный текст файла на коммит `baf896e`. Тесты, макеты и бесплатный путь HF Spaces не включены.

| Документ | Что внутри |
|---|---|
| `code--server--orderStore.ts.md` | дирижёр конвейера: статусы, озвучка, кадры, раскадровка, клипы, отбор, монтаж, звук, аудит, смета |
| `code--server--writersRoom.ts.md` | сюжеты, сценарий, критик, автопроверки сценария |
| `code--server--geminiPipeline.ts.md` | озвучка Gemini, фактчек, проверки кадров, мастер-кадра, раскадровки, клипов, судья дублей, аудит |
| `code--server--visualStyle.ts.md` | стиль 2D, описания героев, задания кадров и движения |
| `code--server--look.ts.md` | стиль 3D, 3D-двойники, перерисовка 2D → 3D |
| `code--server--animationDirector.ts.md` | режиссёр анимации |
| `code--server--waveSpeed.ts.md` | модели WaveSpeed, цены, журнал трат и лимиты |
| `code--server--llm.ts.md` | вызовы Claude, роли, модели, effort, учёт стоимости |
| `code--server--promptLanguage.ts.md` | английский шлюз |
| `code--server--soundDesign.ts.md`, `code--server--musicDirector.ts.md` | звук и музыка |
| `code--server--videoRenderer.ts.md` | монтаж ffmpeg, субтитры |
| `code--server--types.ts.md` | модель данных заказа, плана, проверок |
| `code--server--cast.ts.md`, `code--server--tone.ts.md` | герои, голоса, тон и живая речь |
| `code--server--styleDuel.ts.md`, `code--tools--style_duel.mts.md` | тест 2D/3D «Щёлк» с жёстким лимитом |
| `code--server.ts.md` | HTTP API студии |
| `config--package.json.md`, `config--tsconfig.json.md`, `config--vite.config.ts.md` | сборка |
| `config--env-variables.md` | все переменные окружения: имена и назначение, без значений |
| `config--cast--index.json.md`, `config--cast--cards--P10.json.md`, `config--cast--cards--P12.json.md` | каталог героев и карточки Анвара и Азиза |
| `config--style--STYLE.md.md` | описание листов стиля |
