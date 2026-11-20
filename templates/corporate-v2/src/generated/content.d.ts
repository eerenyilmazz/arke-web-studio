export interface Content {
  tagline: string;
  hero: {
    title: string;
    subtitle: string;
    ctaLabel: string;
  };
  about: {
    title: string;
    body: string;
  };
  services: [
    {
      title: string;
      description: string;
      price?: string;
      icon?:
        | "code"
        | "mobile"
        | "globe"
        | "qr"
        | "box"
        | "chart"
        | "cart"
        | "scissors"
        | "tooth"
        | "home"
        | "hammer"
        | "leaf"
        | "car"
        | "scales"
        | "heart"
        | "cup"
        | "bread"
        | "sparkle"
        | "shield"
        | "clock"
        | "calendar"
        | "chat"
        | "camera"
        | "star";
    },
    ...{
      title: string;
      description: string;
      price?: string;
      icon?:
        | "code"
        | "mobile"
        | "globe"
        | "qr"
        | "box"
        | "chart"
        | "cart"
        | "scissors"
        | "tooth"
        | "home"
        | "hammer"
        | "leaf"
        | "car"
        | "scales"
        | "heart"
        | "cup"
        | "bread"
        | "sparkle"
        | "shield"
        | "clock"
        | "calendar"
        | "chat"
        | "camera"
        | "star";
    }[]
  ];
  gallery?: {
    src: string;
    alt: string;
  }[];
  testimonials?: {
    quote: string;
    author: string;
  }[];
  faq?: {
    question: string;
    answer: string;
  }[];
  contact: {
    title: string;
    intro: string;
  };
  process?: {
    title: string;
    description: string;
  }[];
  highlights?: {
    title: string;
    text: string;
  }[];
  whatsappMessage?: string;
  seo: {
    home: {
      title: string;
      description: string;
    };
    about?: {
      title: string;
      description: string;
    };
    services?: {
      title: string;
      description: string;
    };
    gallery?: {
      title: string;
      description: string;
    };
    contact?: {
      title: string;
      description: string;
    };
  };
}
