import { Guard } from "typebox/guard";

export const {
  IsBigInt: isBigInt,
  IsBoolean: isBoolean,
  IsFunction: isFunction,
  IsString: isString,
  IsSymbol: isSymbol,
} = Guard;

// Result previews and code cells distinguish non-finite numbers from other kinds.
export function isNumber<T>(value: T): value is T & number {
  return (
    Guard.IsNumber(value) ||
    Number.isNaN(value) ||
    value === Infinity ||
    value === -Infinity
  );
}

export function isObjectValue<T>(value: T): value is T & (object | null) {
  return value === null || Guard.IsObject(value);
}

export function runtimeKind<T>(value: T) {
  if (value === undefined) return "undefined";
  if (isObjectValue(value)) return "object";
  if (isString(value)) return "string";
  if (isNumber(value)) return "number";
  if (isBoolean(value)) return "boolean";
  if (isBigInt(value)) return "bigint";
  if (isSymbol(value)) return "symbol";
  if (isFunction(value)) return "function";
  throw Error("Unexpected runtime value");
}

/** Read a platform error code without assuming every thrown value is an Error. */
export function errorCode(cause: unknown) {
  return cause !== null && isObjectValue(cause) && "code" in cause
    ? cause.code
    : undefined;
}

export function errorMessage(cause: unknown): string {
  const message =
    cause !== null && isObjectValue(cause) && "message" in cause
      ? cause.message
      : undefined;
  return String(message ?? cause);
}
