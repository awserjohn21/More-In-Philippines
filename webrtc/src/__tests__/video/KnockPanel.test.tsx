import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import KnockPanel from "../../components/Video/KnockPanel";

const twoWaiting = [
  { peerId: "p1", displayName: "John" },
  { peerId: "p2", displayName: "Maria Santos" },
];

function renderPanel(overrides: Partial<React.ComponentProps<typeof KnockPanel>> = {}) {
  const props = {
    requests: twoWaiting,
    hidden: false,
    isPhone: false,
    onAdmit: jest.fn(),
    onDeny: jest.fn(),
    onHide: jest.fn(),
    onShow: jest.fn(),
    ...overrides,
  };
  render(<KnockPanel {...props} />);
  return props;
}

describe("KnockPanel", () => {
  it("lists each waiting person once, with the count in the heading", () => {
    renderPanel();
    expect(screen.getByRole("region", { name: "Waiting to join" })).toBeInTheDocument();
    expect(screen.getByText("Waiting to join · 2")).toBeInTheDocument();
    expect(screen.getByText("John")).toBeInTheDocument();
    expect(screen.getByText("Maria Santos")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Admit" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Deny" })).toHaveLength(2);
    expect(screen.queryByText("Requesting to join")).not.toBeInTheDocument();
  });

  it("admits or denies the person on that row", async () => {
    const props = renderPanel();
    await userEvent.click(screen.getAllByRole("button", { name: "Admit" })[1]);
    expect(props.onAdmit).toHaveBeenCalledWith("p2");
    await userEvent.click(screen.getAllByRole("button", { name: "Deny" })[0]);
    expect(props.onDeny).toHaveBeenCalledWith("p1");
  });

  it("hides the list from its header button", async () => {
    const props = renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Hide waiting list" }));
    expect(props.onHide).toHaveBeenCalledTimes(1);
  });

  it("collapses to a waiting chip on a computer that brings the list back", async () => {
    const props = renderPanel({ hidden: true });
    expect(screen.queryByRole("region", { name: "Waiting to join" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /2 waiting/ }));
    expect(props.onShow).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when hidden on a phone, whose chip lives in the chips row", () => {
    const { container } = render(
      <KnockPanel requests={twoWaiting} hidden isPhone onAdmit={jest.fn()} onDeny={jest.fn()} onHide={jest.fn()} onShow={jest.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
