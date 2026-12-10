/**
 * Self-test fixtures (Phase 17): four original test scripts written by the builder on neutral subjects, one per
 * look, each with four chapter headings, plus the facts, titles and description pieces the test video uses.
 *
 * Every paragraph is one or two short sentences (12–17 words, no digits), so the free mock voice speaks each one in
 * well under six seconds and every scene cut can land on the pause between paragraphs (rule 17). The full script is
 * about 2 min 30 s with a real voice; the quick builder suite uses the first three paragraphs of each chapter.
 */

export type SelftestLook = "doodle" | "cards" | "maps" | "painted";
export const SELFTEST_LOOKS: readonly SelftestLook[] = ["doodle", "cards", "maps", "painted"];

export type Fixture = {
  look: SelftestLook;
  /** The card's name on the Self-test page. */
  label: string;
  /** The channel whose profile the test uses. */
  channel: string;
  title: string;
  chapters: { title: string; paragraphs: string[] }[];
  /** Two facts for step 1, each with the script line it comes from. */
  facts: { claim: string; line: string }[];
  titles: [string, string, string];
  hook: string;
  tags: string[];
  pinned: string;
  /** Words on the placeholder thumbnails (they all say TEST). */
  thumbWords: string;
  /** Sides of the comparison look (cards only). */
  sides?: { slot: "A" | "B"; name: string; file: string }[];
};

export const FIXTURES: Record<SelftestLook, Fixture> = {
  doodle: {
    look: "doodle",
    label: "Whiteboard doodle",
    channel: "Handset Graveyard",
    title: "The Pager Network That Went Quiet",
    chapters: [
      {
        title: "Beeps on every belt",
        paragraphs: [
          "Long before everyone carried a phone, a small box on the belt did the talking.",
          "It was called a pager, and it could only show a short number or a few words.",
          "A regional service named Northline built towers across farm towns and quiet river valleys.",
          "Doctors, plumbers and delivery drivers clipped the little boxes on and waited for the beep.",
          "When it buzzed, they found a pay phone, dialled the number and called the sender back.",
          "It sounds slow today, yet for many workers it felt like a small kind of magic.",
          "Northline grew quickly, adding new towers every season and signing up whole hospitals at once.",
        ],
      },
      {
        title: "How a page found you",
        paragraphs: [
          "Every message began as a phone call to a central desk run by patient operators.",
          "The operator typed the message, and a computer turned it into a burst of radio tones.",
          "Every tower in the region sent that same burst at the same moment, over and over.",
          "Each pager listened for its own short address, ignoring every message meant for someone else.",
          "When the address matched, the pager woke up, beeped loudly and showed the waiting words.",
          "Because towers shouted across whole counties, a page could reach you deep inside a building.",
          "That reach was the quiet strength that kept pagers alive long after mobile phones arrived.",
        ],
      },
      {
        title: "The slow fade",
        paragraphs: [
          "Then mobile phones became smaller, cheaper and able to send text messages of their own.",
          "Workers no longer needed to hunt for a pay phone, because the phone was already in hand.",
          "Northline lowered its prices, but every month more customers returned their little belt boxes.",
          "Keeping hundreds of towers running cost almost the same, whether few people paid or many.",
          "The company sold off the quieter valleys first and kept only the busiest city towers.",
          "Hospitals stayed loyal the longest, because a page still reached the basement wards reliably.",
          "Even so, the bills kept rising while the list of paying customers kept shrinking.",
        ],
      },
      {
        title: "Switching off the towers",
        paragraphs: [
          "One winter morning, Northline told its last customers that the network would soon go quiet.",
          "Engineers drove from tower to tower, switching off transmitters and packing the radios into crates.",
          "On the final night, the operators sent one last page that simply said thank you.",
          "Thousands of belt boxes across the region beeped together, then never made another sound.",
          "Today a few of those pagers sit in drawers, their tiny screens blank and silent.",
          "They remind us that even a clever network can vanish when a better habit arrives.",
          "The towers are gone, but the beep still lives in the memory of everyone who wore one.",
        ],
      },
    ],
    facts: [
      { claim: "Pagers could only show a short number or a few words.", line: "It was called a pager, and it could only show a short number or a few words." },
      { claim: "Every tower sent the same page burst at the same moment.", line: "Every tower in the region sent that same burst at the same moment, over and over." },
    ],
    titles: ["The Pager Network That Went Quiet", "Why the Belt Beeper Vanished", "The Last Page Ever Sent"],
    hook: "How a quiet network of radio towers kept doctors and plumbers connected, and why it vanished.",
    tags: ["pager network", "old pagers", "paging service", "radio towers", "belt beeper", "tech history", "forgotten networks", "test video"],
    pinned: "Did anyone in your family ever carry a pager? Tell us below.",
    thumbWords: "TEST",
  },
  cards: {
    look: "cards",
    label: "Comparison cards",
    channel: "Prompt To Frame",
    title: "Two Ways to Explain a Lighthouse Lens",
    sides: [
      { slot: "A", name: "Run A", file: "side-a.mp4" },
      { slot: "B", name: "Run B", file: "side-b.mp4" },
    ],
    chapters: [
      {
        title: "The same question twice",
        paragraphs: [
          "Today we asked the same question twice and watched two runs answer it side by side.",
          "The question was simple: explain how a lighthouse lens throws its light so far.",
          "Run A appears on the left, and Run B appears on the right of the screen.",
          "Both runs were given the same words, the same time limit and no extra help.",
          "We recorded every second, so you can see how each answer was built from the start.",
          "Watch the structure, the drawings and the moment each run reaches the key idea.",
          "At the end, we score both answers on clarity, accuracy and how easy they are to follow.",
        ],
      },
      {
        title: "How the lens works",
        paragraphs: [
          "A lighthouse lens is made from rings of glass arranged around a single bright lamp.",
          "Each ring is shaped like a thin slice of a much larger and heavier curved lens.",
          "Together, the rings bend scattered light into one strong beam pointing out to sea.",
          "Because the glass is cut into slices, the lens stays lighter than one solid block.",
          "The whole lens slowly turns, so ships far away see a flash instead of a steady glow.",
          "Each lighthouse has its own flash pattern, so sailors can tell which coast they are near.",
          "That is the core idea both runs needed to explain in their own way.",
        ],
      },
      {
        title: "Watching the two runs",
        paragraphs: [
          "Run A started with a drawing of the lamp, then added the glass rings one by one.",
          "Its explanation was slow at first, but every step built neatly on the one before.",
          "Run B started with the beam at sea, then worked backward to the lamp and lens.",
          "That approach grabbed attention quickly, yet it skipped over why the rings are sliced.",
          "Both runs mentioned the turning lens, though only Run A explained the flash pattern clearly.",
          "Run B used fewer words, which made its answer quicker to read on a small screen.",
          "Neither run made a serious mistake, but their styles felt very different from each other.",
        ],
      },
      {
        title: "The scores",
        paragraphs: [
          "For clarity, Run A wins, because a beginner could follow every step without getting lost.",
          "For speed, Run B wins, because its answer reached the main idea in fewer lines.",
          "For accuracy, both runs scored well, with only small details left out on each side.",
          "Overall, Run A takes the round by a narrow margin, thanks to its careful structure.",
          "The lesson is simple: the order of an explanation matters as much as its facts.",
          "Try asking your own question twice, and see which style helps you understand faster.",
          "Thanks for watching, and tell us which run you would choose in the comments below.",
        ],
      },
    ],
    facts: [
      { claim: "A lighthouse lens is made from rings of glass around one lamp.", line: "A lighthouse lens is made from rings of glass arranged around a single bright lamp." },
      { claim: "Each lighthouse has its own flash pattern.", line: "Each lighthouse has its own flash pattern, so sailors can tell which coast they are near." },
    ],
    titles: ["Two Ways to Explain a Lighthouse Lens", "Run A vs Run B: The Lighthouse Lens", "Same Question, Two Answers"],
    hook: "We asked the same lighthouse question twice and compared both answers side by side.",
    tags: ["lighthouse lens", "side by side", "comparison", "explainer test", "same prompt", "run a vs run b", "how lenses work", "test video"],
    pinned: "Which run explained it better for you, A or B?",
    thumbWords: "TEST",
  },
  maps: {
    look: "maps",
    label: "Dark maps",
    channel: "The Vanishing Road",
    title: "The Long Crossing Between Venice and Alexandria",
    chapters: [
      {
        title: "Two harbours, one sea",
        paragraphs: [
          "For centuries, two busy harbours faced each other across the eastern waters of the Mediterranean.",
          "In the north stood Venice, a city of canals built on wooden posts and stubborn hope.",
          "In the south lay Alexandria, an ancient port where caravans met ships from every direction.",
          "Between them ran a trading route that sailors simply called the long crossing.",
          "Merchants carried salt, cloth and glass south, then returned with spices, paper and cotton.",
          "Each voyage took weeks, and every captain knew the dangers waiting along the way.",
          "Yet the profits were so large that new ships set sail every single spring.",
        ],
      },
      {
        title: "Reading the wind",
        paragraphs: [
          "Sailors planned each crossing around the seasons, because the winds decided everything at sea.",
          "In spring, steady northern winds pushed the heavy ships south toward the African coast.",
          "In late summer, captains waited for gentler breezes that could carry them home again.",
          "Pilots followed the coasts of islands, using headlands and lighthouses as their guiding marks.",
          "At night they read the stars, keeping a careful log of speed and direction.",
          "A single storm could scatter a whole fleet across hundreds of miles of open water.",
          "The best pilots were paid well, because their knowledge kept ships and cargo safe.",
        ],
      },
      {
        title: "Markets on the water",
        paragraphs: [
          "When a fleet reached Alexandria, the harbour filled with shouting traders and creaking cranes.",
          "Inspectors counted every bale, and the city collected a careful tax on each one.",
          "Venetian merchants rented warehouses near the docks and stayed for weeks to bargain.",
          "They trusted local partners and carried letters of credit instead of heavy chests of gold.",
          "Back in Venice, the same goods were sold again to buyers from across the continent.",
          "The route turned both harbours into crossroads where ideas travelled alongside spices and cloth.",
          "Recipes, songs and new ways of counting money moved along the route with every ship.",
        ],
      },
      {
        title: "When the route went quiet",
        paragraphs: [
          "Over time, sailors found longer routes around Africa that reached the spice markets directly.",
          "Bigger ships could now sail past the old harbour without paying its heavy taxes.",
          "Fewer fleets made the long crossing, and the warehouses near the docks slowly emptied.",
          "Venice turned toward making glass, books and fine cloth for buyers closer to home.",
          "Alexandria waited for trade to return, and much later new canals brought it back.",
          "Today, the long crossing survives mostly in old ledgers, maps and harbour records.",
          "Yet both cities still carry the memory of the ships that once linked them together.",
        ],
      },
    ],
    facts: [
      { claim: "Venice was built on wooden posts.", line: "In the north stood Venice, a city of canals built on wooden posts and stubborn hope." },
      { claim: "Spring winds pushed ships south toward the African coast.", line: "In spring, steady northern winds pushed the heavy ships south toward the African coast." },
    ],
    titles: ["The Long Crossing Between Venice and Alexandria", "The Forgotten Sea Road of Spices", "Why the Long Crossing Went Quiet"],
    hook: "Two harbours, one sea and a trading route that shaped both cities before it faded away.",
    tags: ["venice", "alexandria", "trade route", "mediterranean history", "spice trade", "old sea roads", "maritime history", "test video"],
    pinned: "Which old trade route should we map next?",
    thumbWords: "TEST",
  },
  painted: {
    look: "painted",
    label: "AI-painted",
    channel: "Handset Graveyard",
    title: "How a Pendulum Clock Keeps Time",
    chapters: [
      {
        title: "A swinging idea",
        paragraphs: [
          "Long ago, keeping time meant watching shadows, burning candles or pouring sand through narrow glass.",
          "None of those methods stayed accurate for long, especially on a cloudy day or a windy night.",
          "Then curious thinkers noticed something strange about a weight hanging from a long string.",
          "However wide it swung, each swing seemed to take almost exactly the same amount of time.",
          "That steady rhythm suggested a new idea, a clock that counted swings instead of shadows.",
          "Builders began to imagine tall wooden cases with a heavy weight swinging quietly inside.",
          "The pendulum clock was born from patience, careful watching and a simple swinging weight.",
        ],
      },
      {
        title: "The heartbeat inside",
        paragraphs: [
          "Inside the case, the pendulum hangs from a thin spring at the very top.",
          "As it swings, it rocks a small part called the anchor back and forth.",
          "The anchor catches the teeth of an escape wheel, letting it turn just one tooth.",
          "Every tick you hear is that wheel being released and caught again by the anchor.",
          "Each small push from the wheel gives the pendulum just enough energy to keep swinging.",
          "Without those gentle pushes, the swing would slowly shrink until the clock finally stopped.",
          "This quiet partnership between wheel and pendulum is the true heartbeat of the clock.",
        ],
      },
      {
        title: "Weights and gears",
        paragraphs: [
          "A heavy weight on a cord slowly sinks, turning a drum and the gears above it.",
          "The gears are cut so that one wheel turns once every hour, carrying the long hand.",
          "Another set of gears turns the short hand more slowly, around the dial twice a day.",
          "The escape wheel controls the speed, so the falling weight cannot simply race to the floor.",
          "Once a week, the owner winds the cord back up and the whole journey begins again.",
          "Some clocks add chimes, using extra weights and hammers to ring on every quarter hour.",
          "All of that movement still depends on one pendulum swinging at its patient, steady pace.",
        ],
      },
      {
        title: "Fine tuning time",
        paragraphs: [
          "A pendulum clock can drift if its swinging weight sits a little too high or low.",
          "Moving the weight down makes each swing slower, so the clock begins to lose time.",
          "Moving the weight up makes each swing faster, so the clock begins to gain time.",
          "Clockmakers turned a small nut under the weight until the hands matched the sun again.",
          "Heat could stretch a metal rod, so later designs mixed metals that balanced each other.",
          "With care, a good pendulum clock kept time better than almost anything before it.",
          "Next time you hear a slow tick in a quiet hallway, picture that patient swinging weight.",
        ],
      },
    ],
    facts: [
      { claim: "Each swing of a pendulum takes almost the same time however wide it swings.", line: "However wide it swung, each swing seemed to take almost exactly the same amount of time." },
      { claim: "Moving the pendulum weight down makes the clock lose time.", line: "Moving the weight down makes each swing slower, so the clock begins to lose time." },
    ],
    titles: ["How a Pendulum Clock Keeps Time", "The Heartbeat Inside an Old Clock", "Why a Swinging Weight Tells Time"],
    hook: "A swinging weight, a toothed wheel and a lot of patience: how the pendulum clock keeps time.",
    tags: ["pendulum clock", "how clocks work", "escapement", "clock history", "timekeeping", "old clocks", "mechanical clocks", "test video"],
    pinned: "Is there an old clock ticking somewhere in your home?",
    thumbWords: "TEST",
  },
};

export type ScriptSize = "full" | "quick";

/** Paragraphs per chapter for each size: the quick builder suite keeps three (each chapter stays over 10 s). */
export const QUICK_PARAGRAPHS = 3;

export function chaptersFor(f: Fixture, size: ScriptSize): { title: string; paragraphs: string[] }[] {
  return f.chapters.map((c) => ({ title: c.title, paragraphs: size === "quick" ? c.paragraphs.slice(0, QUICK_PARAGRAPHS) : c.paragraphs }));
}

/** The project script: a "# " heading line before each chapter, a blank line between paragraphs. */
export function scriptText(f: Fixture, size: ScriptSize): string {
  return chaptersFor(f, size)
    .map((c) => [`# ${c.title}`, ...c.paragraphs].join("\n\n"))
    .join("\n\n");
}

/** What the voice reads: the paragraphs only (headings are not spoken). */
export function spokenText(f: Fixture, size: ScriptSize): string {
  return chaptersFor(f, size)
    .flatMap((c) => c.paragraphs)
    .join("\n\n");
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** About how long the script runs with a real voice (150 words a minute), in seconds. */
export function estimatedSeconds(f: Fixture, size: ScriptSize): number {
  return Math.round((wordCount(spokenText(f, size)) / 150) * 60);
}
