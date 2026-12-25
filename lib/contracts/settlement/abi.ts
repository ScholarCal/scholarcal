import { parseAbi } from 'viem'

// ScholarNode chain/src/JobBoard.sol at 33b2404. Omit the credits overload.
export const jobBoardAbi = parseAbi([
  'struct Job { address requester; uint64 receivedAt; uint8 state; address worker; uint96 amount; bytes32 terms; bytes32 delivery; address assignee; bool tokenMode; }',
  'function token() view returns (address)',
  'function job(uint256 id) view returns (Job)',
  'function request(bytes32 terms, uint96 amount, address assignee) returns (uint256)',
  'function claim(uint256 id)',
  'function deliver(uint256 id, bytes32 digest)',
  'function receipt(uint256 id, bytes32 expected)',
  'function approve(uint256 id, bytes32 expected)',
  'function dispute(uint256 id, bytes32 expected)',
  'function autoRelease(uint256 id)',
  'event Requested(uint256 indexed id, address indexed requester, bytes32 terms, uint96 amount, address assignee, bool tokenMode)',
])

export const erc20Abi = parseAbi(['function approve(address spender, uint256 amount) returns (bool)'])
