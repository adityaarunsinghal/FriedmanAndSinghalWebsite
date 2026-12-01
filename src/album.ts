type AlbumPage = {
  image: string;
  date: string;
  title: string;
  alt: string;
};

export function createAlbumNavigation<T>(options: {
  length: number;
  load: (index: number) => Promise<T>;
  show: (index: number, image: T) => void;
  pending: () => void;
  failed: (index: number) => void;
}) {
  let displayed = 0;
  let intended = 0;
  let request = 0;
  async function select(index: number) {
    intended = ((index % options.length) + options.length) % options.length;
    const target = intended;
    const generation = ++request;
    options.pending();
    try {
      const image = await options.load(target);
      if (generation !== request) return;
      options.show(target, image);
      displayed = target;
    } catch {
      if (generation !== request) return;
      intended = displayed;
      options.failed(target);
    }
  }
  return {
    select,
    turn: (direction: number) => select(intended + direction),
  };
}

export const albumPages: AlbumPage[] = [
  {
    image: "/album/abu-dhabi.webp",
    date: "January 22, 2020",
    title:
      "A mirror selfie in Abu Dhabi, on the NYU trip where we became friends.",
    alt: "Ingrid leans over Adi’s shoulder in a mirror framed by colorful fabrics.",
  },
  {
    image: "/album/nyu-dance.webp",
    date: "February 29, 2020",
    title: "Back in New York and dating, we went to an NYU dance together.",
    alt: "Johanne and Adi stand arm in arm on a dance floor lit up in purple.",
  },
  {
    image: "/album/together-again.webp",
    date: "January 23, 2021",
    title:
      "After months of video calls between New York and Texas, we finally got to do this again.",
    alt: "Ingrid rests her head on Adi’s shoulder while he takes their picture in the mirror.",
  },
  {
    image: "/album/meeting-the-friedmans.webp",
    date: "March 21, 2021",
    title: "Adi meets Ingrid’s parents in Niskayuna for the first time.",
    alt: "Adi holds the camera out for a selfie with Ingrid and her parents in their living room.",
  },
  {
    image: "/album/six-flags.webp",
    date: "June 13, 2021",
    title: "A road trip to Six Flags with friends.",
    alt: "Johanne and Adi smile cheek to cheek beside the open car door.",
  },
  {
    image: "/album/us-open.webp",
    date: "September 1, 2021",
    title: "Our seats at the US Open came with a pretty good view.",
    alt: "Adi kisses Ingrid on the cheek high in the stands above a blue tennis court.",
  },
  {
    image: "/album/first-diwali.webp",
    date: "September 15, 2021",
    title: "Ingrid’s first Diwali, with Adi and friends.",
    alt: "Friends in colorful outfits turn to each other and laugh, with Johanne and Adi in the middle.",
  },
  {
    image: "/album/meeting-the-singhals.webp",
    date: "January 8, 2022",
    title: "In Pune, it was Ingrid’s turn to meet Adi’s parents and uncle.",
    alt: "Ingrid, Adi and three members of his family stand together on a green lawn.",
  },
  {
    image: "/album/grandmas-hug.webp",
    date: "January 11, 2022",
    title:
      "Ingrid tries on a new outfit in Pune and gets a hug from Adi’s grandma.",
    alt: "Adi’s cousin smiles in the foreground while Ingrid and Adi’s grandma hug behind her.",
  },
  {
    image: "/album/matching-in-pune.webp",
    date: "January 13, 2022",
    title: "Everyone got the orange-shirt memo in Pune.",
    alt: "Adi’s family and Ingrid sit in a row on stone steps beneath a round tower, all in shades of orange.",
  },
  {
    image: "/album/graduation.webp",
    date: "May 17, 2022",
    title:
      "Graduating from NYU together, two years after that trip to Abu Dhabi.",
    alt: "Johanne and Adi smile in their purple graduation gowns and black mortarboards.",
  },
  {
    image: "/album/graduation-dinner.webp",
    date: "May 17, 2022",
    title: "Graduation dinner was the first time our families met in person.",
    alt: "Johanne and Adi sit with both sets of parents and Adi’s brother around two low restaurant tables.",
  },
  {
    image: "/album/seattle-hike.webp",
    date: "July 23, 2022",
    title: "A Seattle visit turned into a hike with Adi’s new friends.",
    alt: "Ingrid, Adi and two friends squeeze into a selfie among green trees on a misty trail.",
  },
  {
    image: "/album/texas-christmas.webp",
    date: "December 31, 2022",
    title: "Christmas with Adi’s family in Texas had a dress code.",
    alt: "Six family members sit together in matching red plaid, wearing Santa hats and Christmas glasses.",
  },
  {
    image: "/album/san-juan-islands.webp",
    date: "March 25, 2023",
    title: "Two window seats on our day trip to the San Juan Islands.",
    alt: "Johanne and Adi lean together with drinks beside a wide window overlooking the water.",
  },
  {
    image: "/album/mugs-in-philly.webp",
    date: "September 14, 2023",
    title: "Pizza and mug decorating with Ingrid’s labmates in Philadelphia.",
    alt: "Johanne and Adi join a group selfie as friends hold their hand-decorated mugs up to the camera.",
  },
  {
    image: "/album/rocky-run.webp",
    date: "November 9, 2024",
    title: "Running the Rocky Run together in Philadelphia.",
    alt: "Johanne and Adi wear matching black race shirts in a crowd of runners, with the skyline behind them.",
  },
  {
    image: "/album/new-york.webp",
    date: "January 1, 2025",
    title: "Back in New York as Adi started his new job.",
    alt: "Ingrid smiles beneath the New York University station tilework, with a water bottle held up in the foreground.",
  },
  {
    image: "/album/florida.webp",
    date: "March 24, 2025",
    title: "Grandma Edie and Marty",
    alt: "Adi takes a selfie with Ingrid and her family seated on a boat deck overlooking the water.",
  },
  {
    image: "/album/raksha-bandhan.webp",
    date: "August 9, 2025",
    title: "Celebrating Raksha Bandhan with Adi’s family in New Jersey.",
    alt: "Three family members in gold and red sit close together as Ingrid holds up her wrist.",
  },
  {
    image: "/album/austin.webp",
    date: "August 30, 2025",
    title: "Dressed up for a friend’s wedding in Austin.",
    alt: "Johanne and Adi kiss beside tall windows overlooking sunlit trees, wearing a dark suit and a long black dress.",
  },
  {
    image: "/album/proposal.webp",
    date: "September 14, 2025",
    title:
      "In San Francisco, Adi got down on one knee with a bottle of “poison.” It was a nod to the time Ingrid’s dad mixed up “marry me” and “poison me” in Danish.",
    alt: "Adi kneels and offers a small bottle to Ingrid, who bends over laughing beside the foggy coast.",
  },
  {
    image: "/album/yes.webp",
    date: "September 14, 2025",
    title: "Then came the ring. Ingrid said yes.",
    alt: "Ingrid rests her hands on Adi’s shoulders as they smile at each other beside the ocean.",
  },
  {
    image: "/album/first-engaged-selfie.webp",
    date: "September 14, 2025",
    title: "Our first selfie as an engaged couple.",
    alt: "Ingrid holds her ring up to the camera while she and Adi grin from their seats in the car.",
  },
  {
    image: "/album/engagement-party.webp",
    date: "September 14, 2025",
    title:
      "Adi made a wall of memories for the surprise engagement party. Five and a half years fit on it.",
    alt: "Johanne and Adi stand beneath a display of photos and red heart balloons, with rose petals at their feet.",
  },
  {
    image: "/album/golden-gate.webp",
    date: "September 17, 2025",
    title:
      "A few days later, we took our engagement pictures by the Golden Gate Bridge.",
    alt: "Seen from behind, Ingrid rests her ring hand on Adi’s shoulder as they look toward the bridge.",
  },
  {
    image: "/album/jersey-city.webp",
    date: "October 11, 2025",
    title: "Our take on Titanic, with Manhattan across the river.",
    alt: "Ingrid stretches one arm out over a waterfront railing and leans back to kiss Adi.",
  },
  {
    image: "/album/riverside-portrait.webp",
    date: "November 1, 2025",
    title: "Just the two of us by the river.",
    alt: "Johanne and Adi smile shoulder to shoulder in the sunshine with bright autumn leaves behind them.",
  },
  {
    image: "/album/riverside-family.webp",
    date: "November 1, 2025",
    title: "With Ingrid’s parents by the Mohawk River.",
    alt: "Johanne and Adi stand between her parents, with the river and gold-colored trees in the background.",
  },
  {
    image: "/album/thanksgiving.webp",
    date: "November 28, 2025",
    title: "Saying goodbye to Ingrid’s family after Thanksgiving in Plainview.",
    alt: "Johanne and Adi lean into the foreground of a selfie as the family gathers behind them and waves.",
  },
];
