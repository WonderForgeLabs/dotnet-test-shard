import { parseTrxResults, parseArgs, runTests } from '../src/runner';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as exec from '@actions/exec';

const mockExec = exec.exec as jest.MockedFunction<typeof exec.exec>;

describe('parseTrxResults', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('parses test counts from TRX file', () => {
    const trxContent = `<?xml version="1.0" encoding="UTF-8"?>
<TestRun>
  <ResultSummary outcome="Completed">
    <Counters total="10" executed="10" passed="8" failed="1" error="0" timeout="0" aborted="0" inconclusive="0" passedButRunAborted="0" notRunnable="0" notExecuted="0" disconnected="0" warning="0" completed="0" inProgress="0" pending="0" />
  </ResultSummary>
</TestRun>`;
    const trxPath = path.join(tempDir, 'results.trx');
    fs.writeFileSync(trxPath, trxContent);

    const result = parseTrxResults(trxPath);

    expect(result.total).toBe(10);
    expect(result.passed).toBe(8);
    expect(result.failed).toBe(1);
    expect(result.executed).toBe(10);
    expect(result.notExecuted).toBe(0);
  });

  it('parses notExecuted attribute for skipped tests', () => {
    const trxContent = `<?xml version="1.0" encoding="UTF-8"?>
<TestRun>
  <ResultSummary outcome="Completed">
    <Counters total="15" executed="10" passed="8" failed="2" notExecuted="5" />
  </ResultSummary>
</TestRun>`;
    const trxPath = path.join(tempDir, 'skipped.trx');
    fs.writeFileSync(trxPath, trxContent);

    const result = parseTrxResults(trxPath);

    expect(result.total).toBe(15);
    expect(result.executed).toBe(10);
    expect(result.passed).toBe(8);
    expect(result.failed).toBe(2);
    expect(result.notExecuted).toBe(5);
  });

  it('calculates notExecuted from total - executed when attribute is missing', () => {
    const trxContent = `<?xml version="1.0" encoding="UTF-8"?>
<TestRun>
  <ResultSummary outcome="Completed">
    <Counters total="20" executed="15" passed="14" failed="1" />
  </ResultSummary>
</TestRun>`;
    const trxPath = path.join(tempDir, 'no-notexecuted.trx');
    fs.writeFileSync(trxPath, trxContent);

    const result = parseTrxResults(trxPath);

    expect(result.total).toBe(20);
    expect(result.executed).toBe(15);
    expect(result.passed).toBe(14);
    expect(result.failed).toBe(1);
    expect(result.notExecuted).toBe(5); // 20 - 15 = 5
  });

  it('returns zeros for non-existent file', () => {
    const result = parseTrxResults('/nonexistent/path.trx');

    expect(result.total).toBe(0);
    expect(result.passed).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.executed).toBe(0);
    expect(result.notExecuted).toBe(0);
  });

  it('returns zeros for file without counters', () => {
    const trxContent = `<?xml version="1.0" encoding="UTF-8"?>
<TestRun>
  <ResultSummary outcome="Completed">
  </ResultSummary>
</TestRun>`;
    const trxPath = path.join(tempDir, 'empty.trx');
    fs.writeFileSync(trxPath, trxContent);

    const result = parseTrxResults(trxPath);

    expect(result.total).toBe(0);
    expect(result.passed).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.executed).toBe(0);
    expect(result.notExecuted).toBe(0);
  });

  it('handles partial counters', () => {
    const trxContent = `<Counters total="5" passed="3" />`;
    const trxPath = path.join(tempDir, 'partial.trx');
    fs.writeFileSync(trxPath, trxContent);

    const result = parseTrxResults(trxPath);

    expect(result.total).toBe(5);
    expect(result.passed).toBe(3);
    expect(result.failed).toBe(0);
    expect(result.executed).toBe(0);
    expect(result.notExecuted).toBe(5); // 5 - 0 = 5 (fallback calculation)
  });
});

describe('parseArgs', () => {
  it('parses simple arguments without quotes', () => {
    const result = parseArgs('--foo --bar baz');
    expect(result).toEqual(['--foo', '--bar', 'baz']);
  });

  it('parses arguments with double quotes', () => {
    const result = parseArgs('--foo "hello world" --bar');
    expect(result).toEqual(['--foo', 'hello world', '--bar']);
  });

  it('parses arguments with single quotes', () => {
    const result = parseArgs("--foo 'hello world' --bar");
    expect(result).toEqual(['--foo', 'hello world', '--bar']);
  });

  it('parses XPlat Code Coverage format', () => {
    const result = parseArgs('--collect:"XPlat Code Coverage"');
    expect(result).toEqual(['--collect:XPlat Code Coverage']);
  });

  it('handles multiple quoted arguments', () => {
    const result = parseArgs('--foo "first value" --bar "second value"');
    expect(result).toEqual(['--foo', 'first value', '--bar', 'second value']);
  });

  it('handles empty string', () => {
    const result = parseArgs('');
    expect(result).toEqual([]);
  });

  it('handles whitespace-only string', () => {
    const result = parseArgs('   ');
    expect(result).toEqual([]);
  });

  it('handles mixed tabs and spaces', () => {
    const result = parseArgs('--foo\t\t--bar   --baz');
    expect(result).toEqual(['--foo', '--bar', '--baz']);
  });

  it('preserves colons in arguments', () => {
    const result = parseArgs('--logger:trx --collect:coverage');
    expect(result).toEqual(['--logger:trx', '--collect:coverage']);
  });
});

describe('runTests', () => {
  let tempDir: string;

  beforeEach(() => {
    jest.clearAllMocks();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runTests-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates results directory if it does not exist', async () => {
    const resultsDir = path.join(tempDir, 'new-results');
    mockExec.mockResolvedValue(0);

    await runTests(
      'MyProject.csproj',
      'Release',
      false,
      '',
      resultsDir,
      'normal',
      ''
    );

    expect(fs.existsSync(resultsDir)).toBe(true);
  });

  it('builds correct arguments for basic test run', async () => {
    mockExec.mockResolvedValue(0);

    await runTests(
      'MyProject.csproj',
      'Release',
      false,
      '',
      tempDir,
      'normal',
      ''
    );

    expect(mockExec).toHaveBeenCalledWith(
      'dotnet',
      [
        'test',
        'MyProject.csproj',
        '--configuration',
        'Release',
        '--verbosity',
        'normal',
        '--logger',
        'trx',
        '--results-directory',
        tempDir,
      ],
      expect.objectContaining({ ignoreReturnCode: true })
    );
  });

  it('includes --no-build flag when noBuild is true', async () => {
    mockExec.mockResolvedValue(0);

    await runTests(
      'MyProject.csproj',
      'Debug',
      true,
      '',
      tempDir,
      'minimal',
      ''
    );

    expect(mockExec).toHaveBeenCalledWith(
      'dotnet',
      expect.arrayContaining(['--no-build']),
      expect.any(Object)
    );
  });

  it('includes --filter parameter when filter is provided', async () => {
    mockExec.mockResolvedValue(0);

    await runTests(
      'MyProject.csproj',
      'Release',
      false,
      'Category=Unit',
      tempDir,
      'normal',
      ''
    );

    expect(mockExec).toHaveBeenCalledWith(
      'dotnet',
      expect.arrayContaining(['--filter', 'Category=Unit']),
      expect.any(Object)
    );
  });

  it('splits additionalArgs, keeping quoted parts whole', async () => {
    mockExec.mockResolvedValue(0);

    await runTests(
      'MyProject.csproj',
      'Release',
      false,
      '',
      tempDir,
      'normal',
      '--blame --collect:"XPlat Code Coverage"'
    );

    expect(mockExec).toHaveBeenCalledWith(
      'dotnet',
      expect.arrayContaining(['--blame', '--collect:XPlat Code Coverage']),
      expect.any(Object)
    );
  });

  it('handles multiple spaces in additionalArgs', async () => {
    mockExec.mockResolvedValue(0);

    await runTests(
      'MyProject.csproj',
      'Release',
      false,
      '',
      tempDir,
      'normal',
      '--blame   --parallel'
    );

    // Should filter out empty strings from split
    const callArgs = mockExec.mock.calls[0][1] as string[];
    expect(callArgs).toContain('--blame');
    expect(callArgs).toContain('--parallel');
    expect(callArgs.filter((a) => a === '')).toHaveLength(0);
  });

  it('returns correct result with TRX file parsing', async () => {
    const trxContent = `<?xml version="1.0" encoding="UTF-8"?>
<TestRun>
  <ResultSummary outcome="Completed">
    <Counters total="10" executed="10" passed="8" failed="1" />
  </ResultSummary>
</TestRun>`;
    const trxPath = path.join(tempDir, 'test-results.trx');
    fs.writeFileSync(trxPath, trxContent);

    mockExec.mockResolvedValue(0);

    const result = await runTests(
      'MyProject.csproj',
      'Release',
      false,
      '',
      tempDir,
      'normal',
      ''
    );

    expect(result.exitCode).toBe(0);
    expect(result.testsRun).toBe(10);
    expect(result.testsPassed).toBe(8);
    expect(result.testsFailed).toBe(1);
    expect(result.testsSkipped).toBe(0); // total - executed
    expect(result.resultFile).toBe(tempDir);
  });

  it('returns exit code from exec', async () => {
    mockExec.mockResolvedValue(1);

    const result = await runTests(
      'MyProject.csproj',
      'Release',
      false,
      '',
      tempDir,
      'normal',
      ''
    );

    expect(result.exitCode).toBe(1);
  });

  it('handles missing TRX file gracefully', async () => {
    mockExec.mockResolvedValue(0);

    const result = await runTests(
      'MyProject.csproj',
      'Release',
      false,
      '',
      tempDir,
      'normal',
      ''
    );

    expect(result.testsRun).toBe(0);
    expect(result.testsPassed).toBe(0);
    expect(result.testsFailed).toBe(0);
    expect(result.testsSkipped).toBe(0);
  });

  it('adds up the results of every TRX file', async () => {
    fs.writeFileSync(
      path.join(tempDir, 'a.trx'),
      `<Counters total="10" executed="7" passed="5" failed="2" notExecuted="3" />`
    );
    fs.writeFileSync(
      path.join(tempDir, 'b.trx'),
      `<Counters total="4" executed="4" passed="4" failed="0" notExecuted="0" />`
    );
    mockExec.mockResolvedValue(1);

    const result = await runTests('My.slnx', 'Release', false, '', tempDir, 'normal', '');

    expect(result).toMatchObject({
      exitCode: 1,
      testsRun: 11,
      testsPassed: 9,
      testsFailed: 2,
      testsSkipped: 3,
    });
  });

  it('combines noBuild and filter parameters', async () => {
    mockExec.mockResolvedValue(0);

    await runTests(
      'MyProject.csproj',
      'Release',
      true,
      'FullyQualifiedName~Test1',
      tempDir,
      'normal',
      ''
    );

    const callArgs = mockExec.mock.calls[0][1] as string[];
    expect(callArgs).toContain('--no-build');
    expect(callArgs).toContain('--filter');
    expect(callArgs).toContain('FullyQualifiedName~Test1');
  });

  it('uses different verbosity levels', async () => {
    mockExec.mockResolvedValue(0);

    await runTests(
      'MyProject.csproj',
      'Release',
      false,
      '',
      tempDir,
      'detailed',
      ''
    );

    expect(mockExec).toHaveBeenCalledWith(
      'dotnet',
      expect.arrayContaining(['--verbosity', 'detailed']),
      expect.any(Object)
    );
  });
});
