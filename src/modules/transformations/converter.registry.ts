import { Injectable } from '@nestjs/common';

import type { ConversionDirections, Converter } from './converter.types';
import type { TransformationType } from './transformation-type.enum';

/** A module of a new format registers its pairs here; routes and existing pairs do not change. */
@Injectable()
export class ConverterRegistry {
  private readonly converters: Converter[] = [];

  register(converter: Converter): void {
    const { type, source, target } = converter;
    if (this.find(type, source, target)) {
      throw new Error(`Converter ${type}:${source}->${target} is already registered`);
    }
    this.converters.push(converter);
  }

  find(type: TransformationType, source: string, target: string): Converter | undefined {
    return this.converters.find(
      (item) => item.type === type && item.source === source && item.target === target,
    );
  }

  directions(type: TransformationType): ConversionDirections[] {
    const targets = new Map<string, string[]>();
    for (const { source, target } of this.converters.filter((item) => item.type === type)) {
      targets.set(source, [...(targets.get(source) ?? []), target]);
    }
    return [...targets].map(([source, target]) => ({ source, target }));
  }
}
