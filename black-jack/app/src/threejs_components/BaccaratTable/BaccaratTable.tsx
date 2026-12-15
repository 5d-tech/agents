// The baccarat table: the half-moon table (tableKit) in burgundy with a
// warm brass trim and the baccarat cloth (felt.ts). Same props as the
// half-moon table; `commission`, `tiePays` and `pairPays` print this
// table's pay lines.

import { useMemo } from "react";
import HalfMoonTable, {
  type HalfMoonTableProps,
} from "../tableKit/HalfMoonTable";
import { BURGUNDY_TINT, baccaratPrint } from "./felt";

export type BaccaratTableProps = HalfMoonTableProps & {
  commission?: number;
  tiePays?: number;
  pairPays?: number;
};

export default function BaccaratTable({
  commission = 0.05,
  tiePays = 8,
  pairPays = 11,
  ...props
}: BaccaratTableProps) {
  const print = useMemo(
    () => baccaratPrint(commission, tiePays, pairPays),
    [commission, tiePays, pairPays],
  );
  return (
    <HalfMoonTable
      feltColor="#5e1424"
      railColor="#1d1513"
      trimColor="#c8a35c"
      pedestalColor="#2a1c1c"
      logo="Baccarat"
      print={print}
      tint={BURGUNDY_TINT}
      {...props}
    />
  );
}
