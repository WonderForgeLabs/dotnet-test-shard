import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Inputs = Record<string, string>;

const TRX = (passed: number, failed: number) =>
  `<TestRun><Counters total="${passed + failed}" executed="${passed + failed}" passed="${passed}" failed="${failed}" notExecuted="0" /></TestRun>`;

describe('the action', () => {
  let resultsDir: string;

  beforeEach(() => {
    resultsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'action-'));
  });

  afterEach(() => {
    fs.rmSync(resultsDir, { recursive: true, force: true });
  });

  /** index.ts runs the action when it is loaded, so load a fresh copy for each case. */
  async function runAction(
    inputs: Inputs,
    dotnet: { list?: string; listCode?: number; code?: number; trx?: string } = {}
  ) {
    jest.resetModules();
    const core = jest.requireActual('@actions/core') as typeof import('./mocks/core');
    const exec = jest.requireActual('@actions/exec') as typeof import('./mocks/exec');
    const all: Inputs = { 'test-project': 'My.csproj', 'results-directory': resultsDir, ...inputs };
    core.getInput.mockImplementation((name: string) => all[name] ?? '');
    core.summary.addHeading.mockReturnThis();
    core.summary.addTable.mockReturnThis();
    core.summary.write.mockResolvedValue(undefined);
    exec.exec.mockImplementation(
      async (
        _cmd: string,
        args: string[],
        options: { listeners?: { stdout?: (data: Buffer) => void } }
      ) => {
        if (args.includes('--list-tests')) {
          options.listeners?.stdout?.(Buffer.from(dotnet.list ?? ''));
          return dotnet.listCode ?? 0;
        }
        if (dotnet.trx) fs.writeFileSync(path.join(resultsDir, 'r.trx'), dotnet.trx);
        return dotnet.code ?? 0;
      }
    );
    jest.requireActual('../src/index');
    // Let the action's promises settle.
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    return { core, exec };
  }

  const LIST = 'The following Tests are available:\n    Ns.C.A\n    Ns.C.B\n    Ns.C.C\n';

  it.each([
    [{ shard: 'x', 'total-shards': '4' }, 'Invalid shard number: NaN (must be >= 1)'],
    [{ shard: '0', 'total-shards': '4' }, 'Invalid shard number: 0 (must be >= 1)'],
    [{ shard: '1', 'total-shards': 'x' }, 'Invalid total shards: NaN (must be >= 1)'],
    [{ shard: '1', 'total-shards': '0' }, 'Invalid total shards: 0 (must be >= 1)'],
    [{ shard: '5', 'total-shards': '4' }, 'Shard 5 exceeds total shards 4'],
  ])('fails on the inputs %j', async (inputs, message) => {
    const { core, exec } = await runAction(inputs as Inputs);

    expect(core.setFailed).toHaveBeenCalledWith(message);
    expect(exec.exec).not.toHaveBeenCalled();
  });

  it("runs only this shard's tests, with the default settings", async () => {
    const { core, exec } = await runAction(
      { shard: '1', 'total-shards': '2', filter: 'Category=Unit' },
      { list: LIST, trx: TRX(2, 0) }
    );

    const args = exec.exec.mock.calls[1][1] as string[];
    expect(args).toEqual(expect.arrayContaining(['--configuration', 'Release']));
    expect(args[args.indexOf('--filter') + 1]).toBe(
      '(Category=Unit)&((FullyQualifiedName~Ns.C.A)|(FullyQualifiedName~Ns.C.C))'
    );
    expect(core.setOutput).toHaveBeenCalledWith('tests-run', 2);
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('runs everything without discovery for a single shard', async () => {
    const { exec } = await runAction({ shard: '1', 'total-shards': '1' }, { trx: TRX(3, 0) });

    expect(exec.exec).toHaveBeenCalledTimes(1);
    expect(exec.exec.mock.calls[0][1]).not.toContain('--filter');
  });

  it('fails when a test failed', async () => {
    const { core } = await runAction(
      { shard: '1', 'total-shards': '1' },
      { code: 1, trx: TRX(2, 1) }
    );

    expect(core.setFailed).toHaveBeenCalledWith('1 test(s) failed (exit code 1)');
  });

  it('fails when the runner failed before any test ran', async () => {
    const { core } = await runAction({ shard: '1', 'total-shards': '1' }, { code: 1 });

    expect(core.setFailed).toHaveBeenCalledWith(
      'Test runner exited with code 1 and no tests were run'
    );
  });

  it('fails, with the stack, when discovery fails', async () => {
    const { core } = await runAction({ shard: '1', 'total-shards': '2' }, { listCode: 1 });

    expect(core.setFailed).toHaveBeenCalledWith(
      expect.stringContaining('Test discovery failed with exit code 1')
    );
    expect(core.error).toHaveBeenCalledWith(expect.stringContaining('at '));
  });
});
