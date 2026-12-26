import {
  Car,
  Coffee,
  Compass,
  Landmark,
  Martini,
  Plane,
  Ship,
  Sparkles,
  TrainFront,
  Utensils,
  type LucideIcon
} from 'lucide-react';
import type { ItemCategory, ItineraryItem } from '../data/types';
import { resolveTransitMode } from './transitMode';

const CATEGORY_LABELS: Record<ItemCategory, string> = {
  food: 'Food',
  coffee: 'Coffee',
  bars: 'Bars',
  sight: 'Sight',
  transit: 'Transit',
  special: 'Special',
  activity: 'Activity'
};

export function getCategoryLabel(category: ItemCategory): string {
  return CATEGORY_LABELS[category];
}

/**
 * Returns the bare Lucide icon representing an itinerary item's category
 * (using the resolved transport mode icon for 'transit' plans).
 */
export function getCategoryIcon(item: ItineraryItem): LucideIcon {
  switch (item.category) {
    case 'food':
      return Utensils;
    case 'coffee':
      return Coffee;
    case 'bars':
      return Martini;
    case 'sight':
      return Landmark;
    case 'special':
      return Sparkles;
    case 'transit': {
      const mode = resolveTransitMode(item);
      if (mode === 'plane') return Plane;
      if (mode === 'train') return TrainFront;
      if (mode === 'boat') return Ship;
      return Car;
    }
    case 'activity':
    default:
      return Compass;
  }
}
