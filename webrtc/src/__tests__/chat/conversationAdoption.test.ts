import api from "../../components/Utils/apiClient";
import { adoptConversation, resetConversationAdoption } from "../../components/Chat/conversationAdoption";

jest.mock("../../components/Utils/apiClient", () => {
  const actual = jest.requireActual("../../components/Utils/apiClient");
  return {
    __esModule: true,
    default: { get: jest.fn() },
    // Real helper: a refusal is told apart from an outage by its error code.
    extractApiErrorCode: actual.extractApiErrorCode,
  };
});

const mockedGet = api.get as jest.Mock;
const ME = "npub1me";
const PEER = "npub1peer";

const refused = {
  isAxiosError: true,
  response: { status: 403, data: { error: "You can't start a conversation with this account.", code: "FORBIDDEN" } },
  config: {},
};
const outage = { isAxiosError: true, message: "Network Error", config: {} };

describe("adoptConversation", () => {
  beforeEach(() => {
    mockedGet.mockReset();
    resetConversationAdoption();
  });

  it("lists a chat started elsewhere, asking the server once per person", async () => {
    mockedGet.mockResolvedValue({ data: { conversation_id: 7 } });

    const [first, concurrent] = await Promise.all([adoptConversation(ME, PEER), adoptConversation(ME, PEER)]);
    const later = await adoptConversation(ME, PEER);

    expect([first, concurrent, later]).toEqual(["listed", "listed", "listed"]);
    expect(mockedGet).toHaveBeenCalledTimes(1);
    expect(mockedGet).toHaveBeenCalledWith(`/api/chat/conversations/with/${PEER}`);
  });

  it("remembers a refused person and doesn't ask again", async () => {
    mockedGet.mockRejectedValue(refused);

    expect(await adoptConversation(ME, PEER)).toBe("refused");
    expect(await adoptConversation(ME, PEER)).toBe("refused");
    expect(mockedGet).toHaveBeenCalledTimes(1);
  });

  it("a network failure is retried on the next message", async () => {
    mockedGet.mockRejectedValueOnce(outage).mockResolvedValueOnce({ data: { conversation_id: 7 } });

    expect(await adoptConversation(ME, PEER)).toBe("failed");
    expect(await adoptConversation(ME, PEER)).toBe("listed");
    expect(mockedGet).toHaveBeenCalledTimes(2);
  });

  it("a new sign-in starts with nothing remembered", async () => {
    mockedGet.mockRejectedValueOnce(refused).mockResolvedValueOnce({ data: { conversation_id: 7 } });

    expect(await adoptConversation(ME, PEER)).toBe("refused");
    resetConversationAdoption();
    expect(await adoptConversation(ME, PEER)).toBe("listed");
  });

  it("keeps each signed-in account's answers apart", async () => {
    mockedGet.mockRejectedValueOnce(refused).mockResolvedValueOnce({ data: { conversation_id: 7 } });

    expect(await adoptConversation(ME, PEER)).toBe("refused");
    expect(await adoptConversation("npub1other", PEER)).toBe("listed");
  });
});
