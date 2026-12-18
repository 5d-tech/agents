// The blackjack table: the half-moon table (tableKit) in emerald, with the
// blackjack cloth. Same props as the half-moon table.

import HalfMoonTable, {
  type HalfMoonTableProps,
} from "../tableKit/HalfMoonTable";
import { EMERALD_TINT, printBlackjackFelt } from "./felt";

export type BlackJackTableProps = HalfMoonTableProps;

export default function BlackJackTable(props: BlackJackTableProps) {
  return (
    <HalfMoonTable print={printBlackjackFelt} tint={EMERALD_TINT} {...props} />
  );
}
