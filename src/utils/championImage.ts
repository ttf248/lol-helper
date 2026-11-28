import { champDict } from "@/resources/champList";
import { assetUrl } from "./assetUrl";

export const getChampionImageUrl = (id: number) => assetUrl("champion", `${champDict[String(id)]?.alias || id}.png`);
