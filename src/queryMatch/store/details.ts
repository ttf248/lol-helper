import { logger } from "@/utils/logger";
import type { MatchWorkspace } from "./state";
import MatchDetails from "@/queryMatch/utils/matchDetails";
const matchDetails = new MatchDetails();

export const detailsActions = {
    async getMatchDetail(this: MatchWorkspace, gameId: number) {
			const detailRequestId = ++this.detailRequestId;
			this.detailLoading = true;
			this.participantsInfo = null;
			this.matchError = null;
			try {
				const participantsInfo = await matchDetails.queryGameDetail(
					gameId,
					this.summonerId,
					this.sumInfo?.info.puuid,
				);
				if (detailRequestId !== this.detailRequestId) {
					return false;
				}
				if (participantsInfo === null) {
					this.matchError =
						"对局列表已返回，但详情接口没有返回可展示的数据。";
					return false;
				}
				this.participantsInfo = participantsInfo;
				return true;
			} catch (error) {
				if (detailRequestId !== this.detailRequestId) {
					return false;
				}
				logger.error({
					tag: "queryMatch.fetch_details",
					message: "加载对局详情失败",
					context: {
						detailRequestId,
						error: String(error).slice(0, 200),
					},
				});
				this.participantsInfo = null;
				this.matchError =
					"对局详情查询失败，请切换其它对局重试；如果接口无数据，页面会保留当前提示。";
				return false;
			} finally {
				if (detailRequestId === this.detailRequestId) {
					this.detailLoading = false;
				}
			}
		},
		async queryMatchDetail(this: MatchWorkspace, gameId: number, summonerId: number, puuid?: string) {
			return await matchDetails.queryGameDetail(
				gameId,
				summonerId,
				puuid,
			);
		},
};
