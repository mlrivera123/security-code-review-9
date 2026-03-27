import {
  DATA_TYPE,
  DATETIME_REGEX,
  EVENT_DATA_LENGTH,
  EVENT_DATA_MAX_PROPERTIES,
} from './constants';
import type { DynamicDataType } from './types';

export function flattenJSON(
  eventData: Record<string, any>,
  keyValues: { key: string; value: any; dataType: DynamicDataType }[] = [],
  parentKey = '',
): { key: string; value: any; dataType: DynamicDataType }[] {
  if (keyValues.length >= EVENT_DATA_MAX_PROPERTIES) {
    return keyValues;
  }

  return Object.keys(eventData).reduce(
    (acc, key) => {
      if (acc.keyValues.length >= EVENT_DATA_MAX_PROPERTIES) {
        return acc;
      }

      const value = eventData[key];
      const type = typeof eventData[key];

      // nested object
      if (value && type === 'object' && !Array.isArray(value) && !isValidDateValue(value)) {
        flattenJSON(value, acc.keyValues, getKeyName(key, parentKey));
      } else {
        createKey(getKeyName(key, parentKey), value, acc);
      }

      return acc;
    },
    { keyValues, parentKey },
  ).keyValues;
}

export function isValidDateValue(value: string) {
  return typeof value === 'string' && DATETIME_REGEX.test(value);
}

export function getDataType(value: any): string {
  let type: string = typeof value;

  if (isValidDateValue(value)) {
    type = 'date';
  }

  return type;
}

export function getStringValue(value: string, dataType: number) {
  if (value === undefined || value === null) {
    return value;
  }

  let stringValue = value;

  if (dataType === DATA_TYPE.number) {
    stringValue = parseFloat(value).toFixed(4);
  } else if (dataType === DATA_TYPE.date) {
    stringValue = new Date(value).toISOString();
  }

  return String(stringValue).substring(0, EVENT_DATA_LENGTH);
}

function createKey(key: string, value: string, acc: { keyValues: any[]; parentKey: string }) {
  key = key.substring(0, EVENT_DATA_LENGTH);

  const type = getDataType(value);

  let dataType = null;

  switch (type) {
    case 'number':
      dataType = DATA_TYPE.number;
      break;
    case 'string':
      dataType = DATA_TYPE.string;
      break;
    case 'boolean':
      dataType = DATA_TYPE.boolean;
      value = value ? 'true' : 'false';
      break;
    case 'date':
      dataType = DATA_TYPE.date;
      break;
    case 'object':
      dataType = DATA_TYPE.array;
      value = JSON.stringify(value);
      break;
    default:
      dataType = DATA_TYPE.string;
      break;
  }

  acc.keyValues.push({ key, value, dataType });
}

function getKeyName(key: string, parentKey: string) {
  if (!parentKey) {
    return key;
  }

  return `${parentKey}.${key}`;
}

export function objectToArray(obj: object) {
  return Object.keys(obj).map(key => obj[key]);
}
