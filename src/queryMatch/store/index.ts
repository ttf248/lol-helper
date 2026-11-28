import { defineStore } from "pinia";
import { createMatchState } from "./state";
import { profileActions } from "./profile";
import { historyActions } from "./history";
import { detailsActions } from "./details";

export type { SummonerInitTarget } from "./state";
export default defineStore("useMatchStore", {
    state: createMatchState,
    actions: { ...profileActions, ...historyActions, ...detailsActions },
});
