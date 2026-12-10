/**
 * Self-test scripts (Phase 17). Four short original scripts on neutral subjects, written for the test, one per look.
 * Each is about two and a half minutes at a normal pace, with four chapter headings ("# ..." lines, not spoken).
 * Plain words only — no digits, hyphens or apostrophes — so the free pretend voice makes one sound per word and the
 * timing step can match every word. The first paragraph of each chapter is long enough to give the short version
 * (used by the automated suite) three chapters of at least ten seconds each.
 */

export type SelftestLook = "doodle" | "cards" | "maps" | "painted";

export type FixtureScript = { look: SelftestLook; title: string; chapters: { heading: string; paragraphs: string[] }[] };

export const FIXTURE_SCRIPTS: Record<SelftestLook, FixtureScript> = {
  doodle: {
    look: "doodle",
    title: "The pager network that went quiet",
    chapters: [
      {
        heading: "A little box on every belt",
        paragraphs: [
          "Long before every pocket held a smart phone. A small plastic box clipped to a belt was the fastest way to reach a busy person. It could not make calls, and it could not send a reply. But it could beep, and that beep meant someone needed you right now.",
          "Doctors carried them on long night shifts. Plumbers carried them between jobs. Parents carried them at the cinema. A short string of letters or a call back request would scroll across a tiny gray screen. And the person would look for the nearest phone on the wall.",
        ],
      },
      {
        heading: "How the signal found you",
        paragraphs: [
          "The clever part was the network behind the box. Tall transmitters on hills and rooftops sent the same message from many places at once. So the signal could reach a basement, an elevator or a parking garage where a normal radio would simply give up and fall silent.",
          "Each box listened all day for its own short code. When it heard that code, it woke up, stored the message and made its sound. Because it only listened and never talked back, a single small battery could keep it running for many weeks at a time.",
        ],
      },
      {
        heading: "The slow fade",
        paragraphs: [
          "Then mobile phones became cheap, and text messages arrived with them. People no longer wanted a box that could only beep when the same pocket could hold a phone that could call. Reply and even play a simple game. Customers drifted away a few at a time.",
          "The companies that ran the networks cut prices, merged with each other and closed offices. Towers that once carried thousands of messages an hour began to carry only a handful. The engineers who kept them running moved on to newer work, and nobody replaced them.",
        ],
      },
      {
        heading: "The last message",
        paragraphs: [
          "One quiet night, the final network in the region was switched off. There was no ceremony and no farewell beep. The transmitters stopped, and the little boxes in drawers and glove boxes kept listening for a code that would never come again.",
          "Hospitals were the last to let go, because the signal was so dependable inside thick walls. Today a few private systems still exist, but the public network is gone. And the small gray screen has become a reminder of how quickly a useful thing can fade away.",
        ],
      },
    ],
  },
  cards: {
    look: "cards",
    title: "Two ways to keep a clock on time",
    chapters: [
      {
        heading: "The swinging weight",
        paragraphs: [
          "A pendulum clock keeps time with a weight that swings back and forth on a rod. The clever discovery was that each swing takes almost the same time. Whether the swing is wide or narrow, as long as the rod keeps the same length from day to day.",
          "So the clock maker does not need the weight to swing perfectly. The clock only needs to count the swings. A small wheel called the escapement lets one tooth slip past for every swing. And the hands of the clock move forward one tiny step at a time.",
        ],
      },
      {
        heading: "The coiled spring",
        paragraphs: [
          "A pocket watch cannot use a pendulum, because it moves around with the person who carries it. Instead it uses a balance wheel, a small ring that turns one way and then the other. Pulled back each time by a very thin spring coiled like a snail shell.",
          "The balance wheel does the same job as the pendulum. It turns at a steady rhythm, and the escapement counts each turn. Because the spring does not care which way the watch is held. The watch keeps running in a pocket, on a wrist or lying flat on a table.",
        ],
      },
      {
        heading: "Heat, cold and dust",
        paragraphs: [
          "Both designs have the same enemy, and that enemy is change. A metal rod grows a little longer on a warm afternoon, so the pendulum swings a little slower and the clock loses time. A thin spring grows weaker in the heat, and the watch slows down in the very same way.",
          "Clock makers fought back with clever mixtures of metals that barely change size, and with oils that stay smooth in winter. Dust was the other enemy. A single speck in the wrong place could stop a watch, so the best cases were sealed tight against the world.",
        ],
      },
      {
        heading: "Which one wins",
        paragraphs: [
          "On a steady shelf in a quiet room, a good pendulum clock is usually the more accurate of the two. It is large, simple and calm, and it can run for years with only a little care. Many old town clocks still keep good time this way.",
          "The balance wheel wins on freedom. It goes wherever its owner goes, and it made it possible to carry the time on a journey. Both ideas count a steady motion, and both remind us that keeping time is really about counting something that repeats.",
        ],
      },
    ],
  },
  maps: {
    look: "maps",
    title: "The road between two harbors",
    chapters: [
      {
        heading: "Two busy harbors",
        paragraphs: [
          "In the second century AD, two harbor towns sat on opposite shores of a warm inland sea. One town, in the south of Italy, was famous for its olive oil and its pottery. The other was known for its grain fields and its fine woven cloth. Each town had plenty of what the other one needed most.",
          "Sailors had crossed the water between them for generations, but the sea was not always kind. In the stormy months the boats stayed tied up in the harbor. And merchants on both shores waited for calmer weather while their goods sat in dusty warehouses.",
        ],
      },
      {
        heading: "The long way round",
        paragraphs: [
          "So traders began to use a slower but safer path. Carts and pack animals followed the coast, crossing rivers at shallow fords and resting at small villages along the way. The journey took many weeks, but it could be made in almost any season of the year.",
          "The villages along the road grew richer with every caravan. They built inns, wells and stables, and they charged a small fee to cross their bridges. Some of those villages slowly grew into towns of their own, all because the road ran past their door.",
        ],
      },
      {
        heading: "More than goods",
        paragraphs: [
          "The road carried more than oil, grain and cloth. Travelers brought new songs, new recipes and new ways of counting and writing. A word from one harbor town could reach the other within a single season. Carried by a cart driver who stopped to tell a story at every inn.",
          "Over time the two towns began to share festivals and even a few words of the same language. Families on both shores married into each other. The road had turned two separate places into neighbors, even though most people never made the whole journey themselves.",
        ],
      },
      {
        heading: "Where the road went",
        paragraphs: [
          "Eventually better ships made the sea crossing safer, and the slow road lost most of its traffic. Grass grew over the ruts left by the carts, and some of the inns were left empty. Only the strongest bridges were kept in good repair by the villages.",
          "Yet the shape of the road is still there. Modern highways follow parts of the same path. And many towns along the coast still stand exactly where the old caravans used to stop for the night. The route faded, but the places it created are still alive today.",
        ],
      },
    ],
  },
  painted: {
    look: "painted",
    title: "How a lighthouse lens throws light so far",
    chapters: [
      {
        heading: "A small flame on a dark sea",
        paragraphs: [
          "For centuries, a lighthouse was simply a fire or a lamp at the top of a tower. On a clear night it could be seen from a short distance, but most of its light escaped in every direction. Up into the sky and down onto the rocks, where no sailor could ever see it.",
          "Builders tried large curved mirrors behind the flame. The mirrors helped, but they tarnished in the salty air and needed constant polishing. Keepers spent long hours cleaning soot and salt from the glass. And the beam still faded long before it reached the ships that needed it.",
        ],
      },
      {
        heading: "Rings of glass",
        paragraphs: [
          "The answer was a new kind of lens made from many rings of glass instead of one thick piece. Each ring was shaped to bend the light from the flame a little more than the ring inside it. In this way, all of the light left the lens traveling in the same direction.",
          "A single solid lens that size would have been far too heavy and would have cracked as it cooled. The rings kept the lens light and thin. Extra prisms above and below caught the light that would have escaped upward or downward and turned it toward the horizon.",
        ],
      },
      {
        heading: "A beam that turns",
        paragraphs: [
          "Many lighthouses mounted the whole lens on a turntable that floated in a bath of smooth liquid. So a heavy lens could spin with only a gentle push from a clockwork motor. As it turned, the beam swept across the water like the hand of a giant clock moving round the sea.",
          "Each lighthouse was given its own pattern of flashes. One might flash twice and then wait. Another might shine steadily and then blink once. A sailor who counted the flashes could tell exactly which lighthouse was ahead, even on a night with no moon at all.",
        ],
      },
      {
        heading: "Still shining",
        paragraphs: [
          "Today many lighthouses run by themselves, with electric lamps and no keeper living in the tower. Ships also carry satellite maps that show their position at every moment. So the beam is no longer the only guide home through a dark and stormy night.",
          "Yet many of the old glass lenses are still in place, and some still turn every night. They are beautiful objects, glowing like giant jewels. And they remind every visitor that a simple idea about bending light once made the dark sea a far safer place to travel.",
        ],
      },
    ],
  },
};

/** The script as the app stores it: heading lines, then the paragraphs, separated by blank lines. */
export function scriptText(f: FixtureScript, short = false): string {
  const chapters = short ? f.chapters.slice(0, 3) : f.chapters;
  return chapters.map((c) => [`# ${c.heading}`, ...(short ? c.paragraphs.slice(0, 1) : c.paragraphs)].join("\n\n")).join("\n\n");
}
