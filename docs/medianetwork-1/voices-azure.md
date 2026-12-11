# Голоса Azure (2026-12-11)

Ресурс Azure Speech владельца: регион `switzerlandwest`. Ключ хранится как сетевой секрет облачной среды для хоста `switzerlandwest.tts.speech.microsoft.com`. Кредит пробного аккаунта — $200 до января.

## Как устроено

- `server/azureTts.ts`: голоса героев, «режиссёр озвучки» (пометка сценариста → SSML), вызов REST.
- `synthesizeSceneSpeech` (`server/geminiPipeline.ts`) сначала пробует Azure. При любой ошибке Azure реплику озвучивает Gemini.
- Выбор движка: `TTS_PROVIDER=auto|azure|gemini`.
- **Режиссёр озвучки.** Пометка `deliveryEn` («surprised, half-laughing») превращается в темп, высоту и громкость, плюс пауза перед репликой при «hesitant».
  - Тире даёт паузу 220 мс, многоточие — 350 мс.
  - HD-голоса (Dragon HD) сами берут интонацию из текста: им даём только паузы, без prosody.
- **Не работает в облаке.** Виземы и время слов идут только через WebSocket, а прокси облачной среды его не пропускает: проверено, отвечает 404. Для рта — Rhubarb по звуку. Для времени слов — пакетная озвучка Azure (нужен второй хост) или распознавание.

## Голоса героев

У каждого героя один голос на оба языка. Многоязычные голоса говорят по-русски и по-узбекски. Ведущие озвучены родными голосами.

| Герой | Голос | Почему |
|---|---|---|
| MASHA (RU) | ru-RU-SvetlanaNeural | одобрен владельцем как временный |
| MADINA (UZ) | uz-UZ-MadinaNeural | одобрен владельцем как временный |
| P01, 16, тихая | en-US-Phoebe HD | youthful |
| P02, 17, живой | en-GB-Ollie HD | cheerful, casual |
| P03, 21, чёткая | en-US-Evelyn HD | youthful, crisp |
| P04, 23, энергичный | en-US-Andrew HD | confident, warm |
| P05, 29, тёплая | en-US-Ava HD | pleasant, caring |
| P06, 35, баритон | en-US-Brian HD | sincere, calm |
| P07, 43, напор | en-US-Aria HD | confident, warm |
| P08, 51, низкий сухой | en-US-Adam HD | deep |
| P09, 68 | en-US-Serena HD | mature (пожилых HD нет) |
| P10, 70 | en-US-Steffan HD | mature (пожилых HD нет) |
| P11, 9, девочка | zh-CN-XiaoyouMultilingualNeural | детский голос |
| P12, 10, мальчик | en-US-DustinMultilingualNeural, выше на 12% и быстрее на 6% | детских мужских нет |

- **Второй план (28 героев: G, MK, UN, OF, ST).** У каждого свой голос, без повторов с главными. Молодые и средние — Dragon HD: Tessa, Tiana, Xiaochen, Nova, Vivienne, Ada, Bree, Isabella, Ximena, Jane, Thalita, Sonia, Sylvie; Tyler, Jimmie, Juno, Masaru, Remy, Alessio, Ryan, Vance, Florian, Tristan. Пожилые — обычные многоязычные, ниже и медленнее: Lola, Lucien, Marcello, Lewis; Xiaoyu — для 51-летней. Полный список с причинами — в `server/azureTts.ts`.
- **Гости эпизода.** Свободный голос по полу и возрасту из запасного списка, голоса героев не берутся.
- **Источник описаний.** Характер голосов взят из списка голосов Azure (поле VoicePersonalities). Возраст в Azure не указан, поэтому подбор предварительный: нужна проба на слух.

## Ещё не сделано

- Проба на слух 4 вариантов (Gemini, Azure + режиссёр, Azure HD, Seed TTS 3.0) — после решения владельца.
- Seed TTS 3.0 (WaveSpeed, $0.03 за 1000 знаков) понимает пометку сценариста словами и вставки `[laughs]`. Владелец отложил.
