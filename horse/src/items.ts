// Things the horse can pick up, carry in its mouth and put down: what grows
// or lies at places (back the next day, and only in its season), and what
// it put down somewhere before. Put down by the stable, they become its
// collection.

import { Type } from "typebox";
import {
  HOME,
  type HorseState,
  here,
  log,
  mustBeHere,
  type On,
  placeHere,
  placeKey,
} from "./state.ts";
import { type Season, seasonFor } from "./world.ts";

/** Things that grow only in some seasons. */
const SEASONAL = new Map<string, readonly Season[]>([
  ["a windfall apple", ["summer", "autumn"]],
  ["a buttercup", ["spring", "summer"]],
  ["an acorn", ["autumn"]],
]);

/** Things a horse may eat. */
const EDIBLE = /apple|carrot|acorn|berr|clover|sugar|pear|turnip|hay|oat/iu;

/** Whether a horse can eat a thing. */
export const edible = (name: string) => EDIBLE.test(name);

/** At most this many things lie about the world. */
const MAX_DROPPED = 40;

/** What the horse could pick up where it is. */
export function within(state: HorseState): string[] {
  const out: string[] = [];
  const place = placeHere(state);
  const key = place ? placeKey(state.horse.area, place.id) : "";
  if (place?.item && state.taken[key] !== state.day.number) {
    const seasons = SEASONAL.get(place.item);
    if (!seasons || seasons.includes(seasonFor(state.day.number)))
      out.push(place.item);
  }
  for (const thing of state.dropped)
    if (
      thing.area === state.horse.area &&
      Math.abs(thing.x - state.horse.x) <= 1 &&
      Math.abs(thing.y - state.horse.y) <= 1
    )
      out.push(thing.name);
  return out;
}

/** What is lying about in an area, for the scene. */
export function lyingIn(state: HorseState, area: string) {
  return state.dropped
    .filter((thing) => thing.area === area)
    .map(({ x, y, name }) => ({ x, y, name }));
}

/** The events for carrying things. */
export function itemEvents(on: On) {
  return {
    pick_up: on({
      description:
        "Pick something up in your mouth, by its name: something that grows or lies where you are. You can carry one thing at a time.",
      args: Type.Object({ thing: Type.String({ minLength: 1 }) }),
      run: ({ args, app }) => {
        mustBeHere(app);
        const carrying = app.horse.carrying;
        if (carrying)
          throw new Error(
            `you are already carrying ${carrying}; put it down first`,
          );
        const want = args.thing.toLowerCase();
        const options = within(app);
        const name = options.find(
          (o) =>
            o.toLowerCase().includes(want) ||
            want.includes(o.toLowerCase().replace(/^(a|an|the) /u, "")),
        );
        if (!name)
          throw new Error(
            options.length
              ? `there is no "${args.thing}" here; you could pick up ${options.join(", ")}`
              : "there is nothing here to pick up",
          );
        const place = placeHere(app);
        if (place?.item === name)
          app.taken[placeKey(app.horse.area, place.id)] = app.day.number;
        else {
          const at = app.dropped.findIndex(
            (t) =>
              t.name === name &&
              t.area === app.horse.area &&
              Math.abs(t.x - app.horse.x) <= 1 &&
              Math.abs(t.y - app.horse.y) <= 1,
          );
          if (at >= 0) app.dropped.splice(at, 1);
        }
        app.horse.carrying = name;
        log(app, "did", `picked up ${name}`);
        return `You are carrying ${name}.${edible(name) ? " You could eat it (eat_treat)." : ""}`;
      },
    }),
    put_down: on({
      description:
        "Put down what you are carrying, where you stand. Put down by your stable, it joins your collection.",
      run: ({ app }) => {
        mustBeHere(app);
        const name = app.horse.carrying;
        if (!name) throw new Error("you are not carrying anything");
        app.dropped.push({
          area: app.horse.area,
          x: app.horse.x,
          y: app.horse.y,
          name,
        });
        if (app.dropped.length > MAX_DROPPED) app.dropped.splice(0, 1);
        app.horse.carrying = null;
        const collection =
          app.horse.area === HOME && app.horse.place === "stable";
        log(
          app,
          "did",
          `put down ${name}${collection ? " in its collection" : ""}`,
        );
        return collection
          ? `You add ${name} to your collection by the stable.`
          : `You put ${name} down in ${here(app).name}.`;
      },
    }),
  };
}
