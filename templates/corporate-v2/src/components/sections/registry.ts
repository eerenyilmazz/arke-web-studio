import type { SectionId } from "../../lib/data";
import ContactCta from "./ContactCta.astro";
import ContactForm from "./ContactForm.astro";
import Faq from "./Faq.astro";
import Gallery from "./Gallery.astro";
import Hero from "./Hero.astro";
import Highlights from "./Highlights.astro";
import Intro from "./Intro.astro";
import MapBlock from "./MapBlock.astro";
import Process from "./Process.astro";
import Services from "./Services.astro";
import Testimonials from "./Testimonials.astro";

export const SECTIONS: Readonly<Record<SectionId, typeof Hero | null>> = {
  hero: Hero,
  intro: Intro,
  services: Services,
  gallery: Gallery,
  testimonials: Testimonials,
  faq: Faq,
  team: null,
  "contact-cta": ContactCta,
  "contact-form": ContactForm,
  map: MapBlock,
  process: Process,
  highlights: Highlights,
};
