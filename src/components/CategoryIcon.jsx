/**
 * Ícono de una categoría o subcategoría a partir de su nombre en kebab-case
 * ("shopping-basket" → ShoppingBasket). Se importan solo los íconos de la
 * taxonomía (para no cargar toda la librería); si alguno falta, se usa Store.
 */
import {
  Utensils, ChefHat, Sandwich, Package, Croissant, Cake, CupSoda, Store, ShoppingBasket, Apple, Egg, Droplets,
  FlameKindling, SprayCan, Smartphone, Printer, BookOpen, FileText, Palette, Shirt, Tags, GraduationCap, Footprints, Gem, Sparkles,
  Hammer, BrickWall, Wrench, PlugZap, PaintRoller, Trees, Tv, Drill, Brush, WashingMachine, Sofa, Baby, HeartHandshake, Scissors,
  Ruler, Stamp, Pencil, BookOpenCheck, Music, WandSparkles, House, Hand, Eye, HandHeart, Car, PawPrint, Dog, Bath, Bone,
  PartyPopper, Armchair, Gift, Speaker, Truck, Bike, Bus, Megaphone, PocketKnife, Sprout, Recycle, Tag, PackageOpen, Repeat,
  KeyRound, BedDouble, Warehouse, CarFront, IceCreamCone,
} from 'lucide-react'
import { Pupusa, Tortillas } from './IconosPropios.jsx'

const ICONOS = {
  Utensils, Wheat: Tortillas, Flame: Pupusa, ChefHat, Sandwich, Package, Croissant, Cake, CupSoda, Store, ShoppingBasket, Apple, Egg, Droplets,
  FlameKindling, SprayCan, Smartphone, Printer, BookOpen, FileText, Palette, Shirt, Tags, GraduationCap, Footprints, Gem, Sparkles,
  Hammer, BrickWall, Wrench, PlugZap, PaintRoller, Trees, Tv, Drill, Brush, WashingMachine, Sofa, Baby, HeartHandshake, Scissors,
  Ruler, Stamp, Pencil, BookOpenCheck, Music, WandSparkles, House, Hand, Eye, HandHeart, Car, PawPrint, Dog, Bath, Bone,
  PartyPopper, Armchair, Gift, Speaker, Truck, Bike, Bus, Megaphone, PocketKnife, Sprout, Recycle, Tag, PackageOpen, Repeat,
  KeyRound, BedDouble, Warehouse, CarFront, IceCreamCone,
}

const aPascal = (n) => String(n ?? '').split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('')

export function CategoryIcon({ name, className = 'h-5 w-5', ...props }) {
  const Icono = ICONOS[aPascal(name)] ?? Store
  return <Icono className={className} aria-hidden="true" {...props} />
}

export default CategoryIcon
