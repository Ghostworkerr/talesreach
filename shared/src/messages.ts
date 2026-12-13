import { z } from "zod";
import { AdRewardMessage, CosmeticsMessage, EmoteMessage } from "./emotes.js";
import { VoiceJoinMessage, VoiceLeaveMessage, VoiceSignalMessage } from "./voice.js";
import { ChestMessage, InteractMessage, RestMessage, SongRequestMessage } from "./economy.js";
import { AttackMessage, DodgeMessage, GuardMessage, JumpMessage, ReviveMessage } from "./combat.js";
import { EquipMessage, SpecialMessage } from "./weapons.js";
import { LowerSkillMessage, SetTitleMessage, SkillsRequestMessage } from "./skills.js";
import { CookMessage, DrinkMessage, UseItemMessage } from "./survival.js";
import { BuyMessage, CraftMessage, SellMessage, ShopOpenMessage } from "./crafting.js";
import {
  MarketBuyMessage, MarketCancelMessage, MarketListMessage, MarketOpenMessage, OrderCancelMessage, OrderFillMessage, OrderPostMessage,
  ParcelCollectMessage, TradeAcceptMessage, TradeCancelMessage, TradeInviteMessage, TradeOfferMessage, TradeRespondMessage,
} from "./market.js";
import { JobAnswerMessage, JobQuitMessage, JobStartMessage } from "./jobs.js";
import { ReputationRequestMessage } from "./reputation.js";
import { SitMessage } from "./seats.js";
import { EatDishMessage, OrderMealMessage } from "./service.js";
import { WaystoneTravelMessage } from "./waystones.js";
import { BuyMountMessage, MountUpMessage } from "./mounts.js";
import { NpcAskMessage } from "./aiTalk.js";
import { AccuseMessage, NotableActMessage } from "./notables.js";
import { BefriendMessage, KinCompanionMessage, KinReleaseMessage, KinRenameMessage } from "./kin.js";
import { QuestTrackMessage } from "./questGuide.js";
import { SagaSkipMessage } from "./saga.js";
import { ChestPutMessage, ChestTakeMessage, FurniturePickupMessage, FurniturePlaceMessage } from "./furniture.js";
import { HouseAccessMessage, HouseAdmitMessage, HouseBuyMessage, HouseCoinsMessage } from "./housing.js";
import { NpcGiftMessage, RomanceMessage } from "./romance.js";
import { BondEndMessage, BondRequestMessage, BondRespondMessage, FriendRemoveMessage, FriendRequestMessage, FriendRespondMessage } from "./bonds.js";
import { AnswerChallengeMessage, AppointMessage, ChallengeMessage, DismissMessage, KnightMessage, PledgeMessage, ProclaimMessage, RealmActMessage, RealmInfoMessage, RebelMessage, SetPolicyMessage, SetStyleMessage, StandMessage, VoteMessage } from "./realm.js";
import { DeclareWarMessage, GrantMessage, StallBuyMessage, StallLeaveMessage, StallNameMessage, StallOpenMessage, StallRentMessage, StallStockMessage, StallTakeMessage, SuePeaceMessage } from "./commerce.js";
import { GreatHousesMessage, RetireMessage } from "./legacy.js";
import { CalendarMessage, FestivalGiftMessage } from "./events.js";
import { AdoptMessage, ChildPlayMessage, FamilyCrestMessage, FamilyNameMessage } from "./family.js";
import { GuildBannerMessage, GuildChestPutMessage, GuildChestTakeMessage, GuildTreasuryMessage, GuildUpgradeMessage } from "./guildHall.js";
import { GuildCreateMessage, GuildInviteMessage, GuildKickMessage, GuildMotdMessage, GuildRankMessage, GuildRespondMessage } from "./guilds.js";
import { ArrestChoiceMessage, BountyPostMessage, BreakRockMessage, MostWantedMessage, PardonMessage, PickpocketMessage } from "./crime.js";
import { HarvestMessage, PlantMessage, PlotRentMessage, WaterMessage } from "./farming.js";
import { BoardOpenMessage, QuestAbandonMessage, QuestAcceptMessage, QuestLogMessage, QuestTurnInMessage } from "./quests.js";
import { DiscardItemMessage, InventoryRequestMessage, MoveItemMessage, RepairItemMessage } from "./items.js";
import { BlockMessage, ChatMessage, EmptyMessage, PartyInviteMessage, PartyRespondMessage, ReportMessage } from "./chat.js";

/**
 * Every client→server message type has a Zod schema here.
 * The client sends intentions only; the server decides results.
 * Message types are added task by task (movement arrives in 0.2/0.3).
 */

/** "ping": the client asks the server to echo a small number back (connectivity check). */
export const PingMessage = z
  .object({
    n: z.number().int().min(0).max(1_000_000),
  })
  .strict();

/**
 * "input": which way the player wants to walk, as a direction (each axis -1..1).
 * Never a position — the server works out where the player ends up.
 * Each input moves the player for one server tick; `seq` counts up so the
 * client can tell which inputs the server has already applied.
 */
export const InputMessage = z
  .object({
    seq: z.number().int().min(1).max(2 ** 31 - 1),
    x: z.number().min(-1).max(1),
    y: z.number().min(-1).max(1),
  })
  .strict();

export const ClientMessageSchemas = {
  ping: PingMessage,
  input: InputMessage,
  chat: ChatMessage,
  block: BlockMessage,
  unblock: BlockMessage,
  report: ReportMessage,
  partyInvite: PartyInviteMessage,
  partyRespond: PartyRespondMessage,
  partyLeave: EmptyMessage,
  interact: InteractMessage,
  rentRoom: EmptyMessage,
  rest: RestMessage,
  chest: ChestMessage,
  requestSong: SongRequestMessage,
  attack: AttackMessage,
  dodge: DodgeMessage,
  jump: JumpMessage,
  guard: GuardMessage,
  revive: ReviveMessage,
  respawn: EmptyMessage,
  equip: EquipMessage,
  special: SpecialMessage,
  skills: SkillsRequestMessage,
  setTitle: SetTitleMessage,
  reputation: ReputationRequestMessage,
  pickpocket: PickpocketMessage,
  arrestChoice: ArrestChoiceMessage,
  breakRock: BreakRockMessage,
  bountyPost: BountyPostMessage,
  mostWanted: MostWantedMessage,
  pardon: PardonMessage,
  guildCreate: GuildCreateMessage,
  guildInvite: GuildInviteMessage,
  guildRespond: GuildRespondMessage,
  guildLeave: EmptyMessage,
  guildKick: GuildKickMessage,
  guildRank: GuildRankMessage,
  guildMotd: GuildMotdMessage,
  guildInfo: EmptyMessage,
  guildTreasury: GuildTreasuryMessage,
  guildHallBuy: EmptyMessage,
  guildUpgrade: GuildUpgradeMessage,
  guildBanner: GuildBannerMessage,
  guildHallInfo: EmptyMessage,
  guildChestOpen: EmptyMessage,
  guildChestPut: GuildChestPutMessage,
  guildChestTake: GuildChestTakeMessage,
  // Task 3.7a: friendship, courting, weddings.
  npcGift: NpcGiftMessage,
  romance: RomanceMessage,
  heartsInfo: EmptyMessage,
  // Task 3.7b: player friends, bonds and marriage.
  friendRequest: FriendRequestMessage,
  friendRespond: FriendRespondMessage,
  friendRemove: FriendRemoveMessage,
  bondRequest: BondRequestMessage,
  bondRespond: BondRespondMessage,
  bondEnd: BondEndMessage,
  friendsInfo: EmptyMessage,
  orphanage: EmptyMessage,
  adopt: AdoptMessage,
  familyName: FamilyNameMessage,
  familyCrest: FamilyCrestMessage,
  childPlay: ChildPlayMessage,
  familyInfo: EmptyMessage,
  realmInfo: RealmInfoMessage,
  claimThrone: RealmActMessage,
  abdicate: RealmActMessage,
  appoint: AppointMessage,
  dismiss: DismissMessage,
  setPolicy: SetPolicyMessage,
  knight: KnightMessage,
  setStyle: SetStyleMessage,
  proclaim: ProclaimMessage,
  standForCrown: StandMessage,
  vote: VoteMessage,
  rebel: RebelMessage,
  pledge: PledgeMessage,
  challenge: ChallengeMessage,
  answerChallenge: AnswerChallengeMessage,
  grant: GrantMessage,
  retire: RetireMessage,
  greatHouses: GreatHousesMessage,
  calendar: CalendarMessage,
  festivalGift: FestivalGiftMessage,
  emote: EmoteMessage,
  adReward: AdRewardMessage,
  cosmetics: CosmeticsMessage,
  voiceJoin: VoiceJoinMessage,
  voiceLeave: VoiceLeaveMessage,
  voiceSignal: VoiceSignalMessage,
  declareWar: DeclareWarMessage,
  suePeace: SuePeaceMessage,
  stallOpen: StallOpenMessage,
  stallRent: StallRentMessage,
  stallName: StallNameMessage,
  stallStock: StallStockMessage,
  stallTake: StallTakeMessage,
  stallBuy: StallBuyMessage,
  stallLeave: StallLeaveMessage,
  pray: EmptyMessage,
  houseBuy: HouseBuyMessage,
  houseAccess: HouseAccessMessage,
  houseDeposit: HouseCoinsMessage,
  houseWithdraw: HouseCoinsMessage,
  houseAdmit: HouseAdmitMessage,
  houseWake: EmptyMessage,
  houseAbandon: EmptyMessage,
  houseInfo: EmptyMessage,
  sit: SitMessage,
  stand: EmptyMessage,
  orderMeal: OrderMealMessage,
  eatDish: EatDishMessage,
  waystoneTravel: WaystoneTravelMessage,
  stableOpen: EmptyMessage,
  buyMount: BuyMountMessage,
  mountUp: MountUpMessage,
  mountDown: EmptyMessage,
  befriend: BefriendMessage,
  npcAsk: NpcAskMessage,
  accuse: AccuseMessage,
  notableAct: NotableActMessage,
  kinJournal: EmptyMessage,
  kinCompanion: KinCompanionMessage,
  kinRename: KinRenameMessage,
  kinRelease: KinReleaseMessage,
  questTrack: QuestTrackMessage,
  sagaSkip: SagaSkipMessage,
  furniturePlace: FurniturePlaceMessage,
  furniturePickup: FurniturePickupMessage,
  chestOpen: EmptyMessage,
  chestPut: ChestPutMessage,
  chestTake: ChestTakeMessage,
  lowerSkill: LowerSkillMessage,
  inventory: InventoryRequestMessage,
  moveItem: MoveItemMessage,
  discardItem: DiscardItemMessage,
  repairItem: RepairItemMessage,
  useItem: UseItemMessage,
  drink: DrinkMessage,
  cook: CookMessage,
  craft: CraftMessage,
  shopOpen: ShopOpenMessage,
  buy: BuyMessage,
  sell: SellMessage,
  boardOpen: BoardOpenMessage,
  questAccept: QuestAcceptMessage,
  questTurnIn: QuestTurnInMessage,
  questAbandon: QuestAbandonMessage,
  questLog: QuestLogMessage,
  plotRent: PlotRentMessage,
  plant: PlantMessage,
  water: WaterMessage,
  harvest: HarvestMessage,
  marketOpen: MarketOpenMessage,
  marketList: MarketListMessage,
  marketBuy: MarketBuyMessage,
  marketCancel: MarketCancelMessage,
  orderPost: OrderPostMessage,
  orderFill: OrderFillMessage,
  orderCancel: OrderCancelMessage,
  parcelCollect: ParcelCollectMessage,
  tradeInvite: TradeInviteMessage,
  tradeRespond: TradeRespondMessage,
  tradeOffer: TradeOfferMessage,
  tradeAccept: TradeAcceptMessage,
  tradeCancel: TradeCancelMessage,
  jobStart: JobStartMessage,
  jobAnswer: JobAnswerMessage,
  jobQuit: JobQuitMessage,
} as const;

export type ClientMessageType = keyof typeof ClientMessageSchemas;
export type ClientMessage<T extends ClientMessageType> = z.infer<(typeof ClientMessageSchemas)[T]>;

export function isClientMessageType(type: unknown): type is ClientMessageType {
  return typeof type === "string" && Object.hasOwn(ClientMessageSchemas, type);
}

export type ParseResult<T extends ClientMessageType> =
  | { ok: true; type: T; data: ClientMessage<T> }
  | { ok: false; reason: string };

/** Validate an incoming message. Unknown types and bad payloads are rejected. */
export function parseClientMessage(type: unknown, payload: unknown): ParseResult<ClientMessageType> {
  if (!isClientMessageType(type)) return { ok: false, reason: "unknown message type" };
  const result = ClientMessageSchemas[type].safeParse(payload);
  if (!result.success) return { ok: false, reason: "invalid payload" };
  return { ok: true, type, data: result.data };
}
