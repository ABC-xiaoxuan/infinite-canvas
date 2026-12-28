import { FileText, Heart, ImagePlus, Images, Layers, LayoutGrid, Maximize2, Settings2, ShoppingBag, Video } from "lucide-react";

export const navigationTools = [
    {
        slug: "canvas",
        icon: Maximize2,
    },
    {
        slug: "image",
        icon: ImagePlus,
    },
    {
        slug: "video",
        icon: Video,
    },
    {
        slug: "batch",
        icon: Layers,
    },
    {
        slug: "suites",
        icon: LayoutGrid,
    },
    {
        slug: "ecom",
        icon: ShoppingBag,
    },
    {
        slug: "wedding",
        icon: Heart,
    },
    {
        slug: "prompts",
        icon: FileText,
    },
    {
        slug: "assets",
        icon: Images,
    },
    {
        slug: "config",
        icon: Settings2,
    },
] as const;

export type NavigationToolSlug = (typeof navigationTools)[number]["slug"];
