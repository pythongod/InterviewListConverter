const matchMediaListeners = [];
const matchMediaMock = {
  matches: false,
  media: '(prefers-color-scheme: dark)',
  onchange: null,
  addListener: jest.fn((listener) => {
    matchMediaListeners.push(listener);
  }),
  removeListener: jest.fn(),
  addEventListener: jest.fn((eventName, listener) => {
    if (eventName === 'change') {
      matchMediaListeners.push(listener);
    }
  }),
  removeEventListener: jest.fn(),
  dispatchEvent: jest.fn((event) => {
    if (typeof event.matches === 'boolean') {
      matchMediaMock.matches = event.matches;
    }

    matchMediaListeners.forEach((listener) => listener(event));
    return true;
  }),
};

// Mock window.matchMedia for Jest environment
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: jest.fn().mockImplementation(() => matchMediaMock),
});

// Require the module normally
const scriptModule = require('./script');
const {
  applyThemePreference,
  assertValidMicrosoftGraphConfig,
  buildMicrosoftCalendarViewQuery,
  capitalize,
  collectPagedGraphValues,
  convertEmailList,
  copyAllSorted,
  copyToClipboard,
  detectDelimitedRowSeparator,
  detectDelimitedSeparator,
  displayNames,
  extractAttendanceName,
  extractAttendeeNamesFromMeetings,
  filterAndDisplayDecline,
  getNextMicrosoftGraphUrl,
  getStoredThemePreference,
  handleSystemThemeChange,
  isAllowedCsvUpload,
  isLikelyHeaderRow,
  isSafeHttpUrl,
  isValidMicrosoftClientId,
  isValidMicrosoftTenantId,
  normalizeMicrosoftAttendeeName,
  normalizeStatusValue,
  parseCSVtoTextarea,
  persistThemePreference,
  sanitizeSpreadsheetCell,
  sanitizeSpreadsheetLines,
  splitDelimitedRow,
  statusMatches,
  withMicrosoftGraphPageSize,
} = scriptModule;

// Mock alert
global.alert = jest.fn();

// Mock navigator.clipboard properly
Object.defineProperty(navigator, 'clipboard', {
  writable: true,
  value: {
    writeText: jest.fn(() => Promise.resolve())
  }
});

describe('theme preference', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.themePreference;
    document.documentElement.classList.remove('dark');
    matchMediaMock.matches = false;
  });

  test('should default to system preference when no override is stored', () => {
    applyThemePreference();
    expect(getStoredThemePreference()).toBe('system');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    matchMediaMock.matches = true;
    handleSystemThemeChange();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.themePreference).toBe('system');
  });

  test('should not override explicit light/dark choices when system preference changes', () => {
    persistThemePreference('dark');
    applyThemePreference('dark');

    expect(document.documentElement.classList.contains('dark')).toBe(true);

    matchMediaMock.matches = false;
    handleSystemThemeChange();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(getStoredThemePreference()).toBe('dark');
  });
});

describe('Microsoft Graph paging', () => {
  test('should convert absolute Graph nextLink values into relative API paths', () => {
    const payload = {
      '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?$skiptoken=abc'
    };

    expect(getNextMicrosoftGraphUrl(payload)).toBe('/me/calendarView?$skiptoken=abc');
    expect(getNextMicrosoftGraphUrl({})).toBeNull();
  });

  test('should reject non-Graph absolute nextLink hosts', () => {
    expect(getNextMicrosoftGraphUrl({
      '@odata.nextLink': 'https://evil.example/steal'
    })).toBeNull();

    expect(getNextMicrosoftGraphUrl({
      '@odata.nextLink': '//evil.example/steal'
    })).toBeNull();
  });

  test('should allow relative Graph nextLink paths only', () => {
    expect(getNextMicrosoftGraphUrl({
      '@odata.nextLink': '/me/calendarView?$skiptoken=abc'
    })).toBe('/me/calendarView?$skiptoken=abc');
  });

  test('should request calendarView pages with an explicit $top page size', () => {
    const query = buildMicrosoftCalendarViewQuery('calendar-1', '2026-01-01T00:00:00Z', '2026-01-31T00:00:00Z');
    expect(query).toContain('$top=100');
    expect(query).toContain('/me/calendars/calendar-1/calendarView?');
    expect(withMicrosoftGraphPageSize('/me/calendars?$select=id')).toBe('/me/calendars?$select=id&$top=100');
    expect(withMicrosoftGraphPageSize('/me/calendars?$top=50')).toBe('/me/calendars?$top=50');
  });

  test('should collect every Graph page for a normal calendar and keep fetched rows if the page cap is hit', async () => {
    const pages = {
      '/me/calendarView?$top=100': {
        value: [{ id: 'a' }, { id: 'b' }],
        '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?$skiptoken=page2'
      },
      '/me/calendarView?$skiptoken=page2': {
        value: [{ id: 'c' }]
      }
    };

    const normalCalendar = await collectPagedGraphValues(
      async (url) => pages[url],
      '/me/calendarView'
    );
    expect(normalCalendar.truncated).toBe(false);
    expect(normalCalendar.values.map((event) => event.id)).toEqual(['a', 'b', 'c']);

    let fetchCount = 0;
    const cappedCalendar = await collectPagedGraphValues(async () => {
      fetchCount += 1;
      return {
        value: [{ id: `meeting-${fetchCount}` }],
        '@odata.nextLink': `https://graph.microsoft.com/v1.0/me/calendarView?$skiptoken=${fetchCount}`
      };
    }, '/me/calendarView?$top=100');

    expect(cappedCalendar.truncated).toBe(true);
    expect(cappedCalendar.values).toHaveLength(25);
    expect(cappedCalendar.values[0].id).toBe('meeting-1');
    expect(cappedCalendar.values[24].id).toBe('meeting-25');
  });
});

describe('Microsoft Graph config validation', () => {
  test('should accept GUID client IDs and known tenant aliases', () => {
    expect(isValidMicrosoftClientId('11111111-2222-3333-4444-555555555555')).toBe(true);
    expect(isValidMicrosoftTenantId('organizations')).toBe(true);
    expect(isValidMicrosoftTenantId('11111111-2222-3333-4444-555555555555')).toBe(true);
    expect(isValidMicrosoftClientId('not-a-guid')).toBe(false);
    expect(isValidMicrosoftTenantId('evil.com/tenant')).toBe(false);
  });

  test('should accept Microsoft tenant domains such as contoso.onmicrosoft.com', () => {
    expect(isValidMicrosoftTenantId('contoso.onmicrosoft.com')).toBe(true);
    expect(isValidMicrosoftTenantId('Contoso.OnMicrosoft.com')).toBe(true);
    expect(isValidMicrosoftTenantId('contoso.com')).toBe(true);
    expect(isValidMicrosoftTenantId('../evil')).toBe(false);
    expect(isValidMicrosoftTenantId('https://login.microsoftonline.com/contoso.onmicrosoft.com')).toBe(false);
    expect(() => assertValidMicrosoftGraphConfig({
      clientId: '11111111-2222-3333-4444-555555555555',
      tenantId: 'contoso.onmicrosoft.com'
    })).not.toThrow();
  });

  test('should reject incomplete or malformed Graph configs', () => {
    expect(() => assertValidMicrosoftGraphConfig({
      clientId: '',
      tenantId: 'organizations'
    })).toThrow(/Client ID/i);

    expect(() => assertValidMicrosoftGraphConfig({
      clientId: '11111111-2222-3333-4444-555555555555',
      tenantId: '../evil'
    })).toThrow(/Tenant ID/i);
  });
});

describe('URL and spreadsheet safety helpers', () => {
  test('should only treat http(s) URLs as safe external links', () => {
    expect(isSafeHttpUrl('https://outlook.office.com/calendar/item')).toBe(true);
    expect(isSafeHttpUrl('http://example.com')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,hi')).toBe(false);
  });

  test('should neutralize spreadsheet formula injection prefixes', () => {
    expect(sanitizeSpreadsheetCell('=HYPERLINK("http://evil")')).toBe("'=HYPERLINK(\"http://evil\")");
    expect(sanitizeSpreadsheetCell('+cmd')).toBe("'+cmd");
    expect(sanitizeSpreadsheetCell('-2+2')).toBe("'-2+2");
    expect(sanitizeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeSpreadsheetCell('Jane Doe')).toBe('Jane Doe');
    expect(sanitizeSpreadsheetLines('=1+1\nSafe Name')).toBe("'=1+1\nSafe Name");
  });

  test('copyToClipboard should sanitize formula-like lines by default', async () => {
    const mockWriteText = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      writable: true,
      value: { writeText: mockWriteText }
    });

    document.body.innerHTML = '<div id="copyNotification" style="display:none"></div>';
    global.requestAnimationFrame = jest.fn((cb) => cb());
    jest.useFakeTimers();

    copyToClipboard('=CMD|calc\nJohn Doe');
    expect(mockWriteText).toHaveBeenCalledWith("'=CMD|calc\nJohn Doe");

    jest.runAllTimers();
    jest.useRealTimers();
  });
});

describe('CSV upload parsing helpers', () => {
  test('should detect tab vs comma separators and split quoted CSV cells', () => {
    expect(detectDelimitedRowSeparator('a\tb\tc')).toBe('\t');
    expect(detectDelimitedRowSeparator('a,b,c')).toBe(',');
    expect(splitDelimitedRow('"Doe, John",Joined,09:00', ',')).toEqual(['Doe, John', 'Joined', '09:00']);
  });

  test('should accept common attendance text uploads and reject other types', () => {
    expect(isAllowedCsvUpload({ name: 'attendance.csv', type: 'text/csv' })).toBe(true);
    expect(isAllowedCsvUpload({ name: 'attendance.tsv', type: 'text/tab-separated-values' })).toBe(true);
    expect(isAllowedCsvUpload({ name: 'names.txt', type: 'text/plain' })).toBe(true);
    expect(isAllowedCsvUpload({ name: 'payload.exe', type: 'application/octet-stream' })).toBe(false);
  });

  test('should parse comma-separated attendance CSV into the textarea', () => {
    document.body.innerHTML = '<textarea id="inputTextarea"></textarea>';
    parseCSVtoTextarea('Name,Join Time\n"Doe, John",09:00\nJane Smith,09:01');

    expect(document.getElementById('inputTextarea').value).toBe('Doe, John\nJane Smith');
  });

  test('should detect tabs across multi-section Teams reports that start with 1. Summary', () => {
    const teamsReport = [
      '1. Summary',
      'Meeting title\tWeekly standup',
      'Attended participants\t2',
      '',
      '2. Participants',
      'Full Name\tJoin Time\tLeave Time',
      'Doe, John\t09:00\t09:30',
      'Jane Smith\t09:01\t09:31'
    ].join('\n');

    expect(detectDelimitedRowSeparator('1. Summary')).toBe(',');
    expect(detectDelimitedSeparator(teamsReport)).toBe('\t');

    document.body.innerHTML = '<textarea id="inputTextarea"></textarea>';
    parseCSVtoTextarea(teamsReport);
    expect(document.getElementById('inputTextarea').value).toBe('Doe, John\nJane Smith');
  });

  test('should skip German and English Teams attendance header rows', () => {
    expect(isLikelyHeaderRow('Vollständiger Name,Beitrittszeit', ',')).toBe(true);
    expect(isLikelyHeaderRow('Vollständiger Name\tBeitrittszeit', '\t')).toBe(true);
    expect(isLikelyHeaderRow('Full Name\tJoin Time', '\t')).toBe(true);
    expect(isLikelyHeaderRow('Nameless\tJoined', '\t')).toBe(false);

    document.body.innerHTML = '<textarea id="inputTextarea"></textarea>';
    parseCSVtoTextarea('Vollständiger Name,Beitrittszeit\n"Mustermann, Max",09:00\n"Schmidt, Anna",09:01');
    expect(document.getElementById('inputTextarea').value).toBe('Mustermann, Max\nSchmidt, Anna');

    parseCSVtoTextarea('Vollständiger Name\tBeitrittszeit\nMustermann, Max\t09:00\nSchmidt, Anna\t09:01');
    expect(document.getElementById('inputTextarea').value).toBe('Mustermann, Max\nSchmidt, Anna');
  });

  test('should keep unquoted Last, First names when parsing comma-separated rows', () => {
    expect(extractAttendanceName(['Doe', ' John', '09:00'], ',')).toBe('Doe, John');
    expect(extractAttendanceName(['Doe', 'John', 'Abgelehnt'], ',')).toBe('Doe, John');
    expect(extractAttendanceName(['Jane Smith', '09:01'], ',')).toBe('Jane Smith');
    expect(extractAttendanceName(['Doe, John', '09:00'], ',')).toBe('Doe, John');

    document.body.innerHTML = '<textarea id="inputTextarea"></textarea>';
    parseCSVtoTextarea('Name,Join Time\nDoe, John,09:00\nSmith, Jane,09:01');
    expect(document.getElementById('inputTextarea').value).toBe('Doe, John\nSmith, Jane');

    parseCSVtoTextarea('Lastname, First\nLastename, Second\nLastename, Thrid');
    expect(document.getElementById('inputTextarea').value).toBe('Lastname, First\nLastename, Second\nLastename, Thrid');
  });
});

describe('Microsoft 365 attendee extraction', () => {
  test('should normalize display names and skip resource attendees', () => {
    expect(normalizeMicrosoftAttendeeName({
      type: 'required',
      emailAddress: { name: 'Doe, Jane', address: 'jane.doe@example.com' }
    })).toBe('Jane Doe');

    expect(normalizeMicrosoftAttendeeName({
      type: 'resource',
      emailAddress: { name: 'Conference Room', address: 'room@example.com' }
    })).toBeNull();
  });

  test('should fall back to the email local-part when no attendee name exists', () => {
    expect(normalizeMicrosoftAttendeeName({
      type: 'optional',
      emailAddress: { address: 'john.smith@example.com' }
    })).toBe('John Smith');
  });

  test('should deduplicate attendee names across multiple selected meetings', () => {
    const names = extractAttendeeNamesFromMeetings([
      {
        attendees: [
          { type: 'required', emailAddress: { name: 'Doe, Jane', address: 'jane.doe@example.com' } },
          { type: 'optional', emailAddress: { address: 'john.smith@example.com' } }
        ]
      },
      {
        attendees: [
          { type: 'required', emailAddress: { name: 'Jane Doe', address: 'jane.doe@example.com' } },
          { type: 'resource', emailAddress: { name: 'Room 1', address: 'room1@example.com' } }
        ]
      }
    ]);

    expect(names).toEqual(['Jane Doe', 'John Smith']);
  });
});

describe('capitalize', () => {
  test('should return an empty string for an empty input', () => {
    expect(capitalize('')).toBe('');
  });
  test('should return an empty string for nullish input', () => {
    expect(capitalize(null)).toBe('');
    expect(capitalize(undefined)).toBe('');
  });
  test('should capitalize a single lowercase word', () => {
    expect(capitalize('word')).toBe('Word');
  });
  test('should capitalize a single uppercase word and convert rest to lowercase', () => {
    expect(capitalize('WORD')).toBe('Word');
  });
  test('should capitalize a single mixed-case word and convert rest to lowercase', () => {
    expect(capitalize('wOrD')).toBe('Word');
  });
  test('should capitalize each word in a sentence', () => {
    expect(capitalize('hello world from test')).toBe('Hello World From Test');
  });
  test('should handle words separated by dots', () => {
    expect(capitalize('john.doe')).toBe('John Doe');
  });
  test('should handle words separated by dots with surrounding spaces', () => {
    expect(capitalize('  john.doe  ')).toBe('John Doe');
  });
  test('should handle words separated by underscores', () => {
    expect(capitalize('john_doe')).toBe('John Doe');
  });
  test('should handle words separated by underscores with surrounding spaces', () => {
    expect(capitalize('  john_doe  ')).toBe('John Doe');
  });
  test('should handle leading and trailing spaces', () => {
    expect(capitalize('  hello world  ')).toBe('Hello World');
  });
  test('should handle multiple spaces between words', () => {
    expect(capitalize('hello   world')).toBe('Hello World');
  });
  test('should correctly capitalize names with internal spaces like "Mary Anne"', () => {
    expect(capitalize('mary anne smith')).toBe('Mary Anne Smith');
  });
  test('should correctly capitalize "MARY ANNE SMITH"', () => {
    expect(capitalize('MARY ANNE SMITH')).toBe('Mary Anne Smith');
  });
  test('should correctly capitalize "mArY aNNe sMiTh"', () => {
    expect(capitalize('mArY aNNe sMiTh')).toBe('Mary Anne Smith');
  });
  test('should handle names with dots and mixed casing like "jOhN.dOe"', () => {
    expect(capitalize('jOhN.dOe')).toBe('John Doe');
  });
  test('should handle names with underscores and mixed casing like "jAnE_dOe"', () => {
    expect(capitalize('jAnE_dOe')).toBe('Jane Doe');
  });
  test('should handle single letter words', () => {
    expect(capitalize('a b c')).toBe('A B C');
  });
  test('should handle words with numbers (numbers should remain as is)', () => {
    expect(capitalize('test1 test2')).toBe('Test1 Test2');
  });
  test('should handle string with only spaces', () => {
    expect(capitalize('   ')).toBe('');
  });
  test('should handle string with dots and spaces', () => {
    expect(capitalize(' . ')).toBe('');
  });
  test('should handle string with underscores and spaces', () => {
    expect(capitalize(' _ ')).toBe('');
  });
});

describe('convertEmailList', () => {
  let mockDisplayNamesSpy;
  let mockGetElementByIdSpy;

  beforeEach(() => {
    // Spy on scriptModule.displayNames (which is now called via module.exports.displayNames)
    mockDisplayNamesSpy = jest.spyOn(scriptModule, 'displayNames').mockImplementation(() => {});
    // Spy on document.getElementById
    mockGetElementByIdSpy = jest.spyOn(document, 'getElementById');
    
    // Clear alert mock calls before each test
    global.alert.mockClear();
  });

  afterEach(() => {
    // Restore the original implementations after each test
    mockDisplayNamesSpy.mockRestore();
    mockGetElementByIdSpy.mockRestore();
  });

  // Helper function to sort arrays for comparison
  const sorted = (arr) => [...arr].sort();

  test('should process mixed input: "User Name" <user.name@example.com>; another.user@example.net', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: '"User Name" <user.name@example.com>; another.user@example.net' });
    convertEmailList();
    expect(mockDisplayNamesSpy).toHaveBeenCalledTimes(1);
    expect(sorted(mockDisplayNamesSpy.mock.calls[0][0])).toEqual(sorted(["User Name", "Another User"]));
  });

  test('should process single email: test@example.com', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: 'test@example.com' });
    convertEmailList();
    expect(mockDisplayNamesSpy).toHaveBeenCalledWith(['Test']); // Updated expectation
  });

  test('should process "Doe, John" <john.doe@example.com>', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: '"Doe, John" <john.doe@example.com>' });
    convertEmailList();
    expect(mockDisplayNamesSpy).toHaveBeenCalledWith(['John Doe']);
  });

  test('should process unquoted display name email format: John Doe <john.doe@example.com>', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: 'John Doe <john.doe@example.com>' });
    convertEmailList();
    expect(mockDisplayNamesSpy).toHaveBeenCalledWith(['John Doe']);
  });

  test('should process: plainname, "Another, Person" <ap@example.com>, last@example.org', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: 'plainname, "Another, Person" <ap@example.com>, last@example.org' });
    convertEmailList();
    expect(mockDisplayNamesSpy).toHaveBeenCalledTimes(1);
    const expected = ["Plainname", "Person Another", "Last"];
    expect(sorted(mockDisplayNamesSpy.mock.calls[0][0])).toEqual(sorted(expected));
    expect(mockDisplayNamesSpy.mock.calls[0][0].length).toBe(expected.length);
  });

  test('should process malformed input: malformed; "Only Name", <justemail@example.com>', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: 'malformed; "Only Name", <justemail@example.com>' });
    convertEmailList();
    expect(mockDisplayNamesSpy).toHaveBeenCalledTimes(1);
    const expected = ["Only Name", "Justemail"]; // Updated expectation for justemail
    const actual = sorted(mockDisplayNamesSpy.mock.calls[0][0]);
    expect(actual).toEqual(sorted(expected));
    expect(actual).not.toContain("Malformed"); 
    expect(actual.length).toBe(expected.length);
  });

  test('should handle empty input string', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: '' });
    convertEmailList();
    expect(global.alert).toHaveBeenCalledWith("Email list input is empty.");
    expect(mockDisplayNamesSpy).toHaveBeenCalledWith([]);
  });
  
  test('should handle input with only spaces', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: '   ' });
    convertEmailList();
    expect(global.alert).toHaveBeenCalledWith("Email list input is empty.");
    expect(mockDisplayNamesSpy).toHaveBeenCalledWith([]);
  });

  test('should process input with mixed separators: name1@domain.com, "Name, Two" <n2@d.co>; name3@d.com\\n"Four, Name" <n4@d.com>', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: 'name1@domain.com, "Name, Two" <n2@d.co>; name3@d.com\n"Four, Name" <n4@d.com>' });
    convertEmailList();
    // Based on new rules: name1@domain.com -> Name1, name3@d.com -> Name3
    // "Name, Two" <n2@d.co> -> Two Name (name part from email regex)
    // "Four, Name" <n4@d.com> -> Name Four (name part from email regex)
    const expectedNames = ["Name1", "Two Name", "Name3", "Name Four"];
    expect(mockDisplayNamesSpy).toHaveBeenCalledTimes(1);
    expect(sorted(mockDisplayNamesSpy.mock.calls[0][0])).toEqual(sorted(expectedNames));
    expect(mockDisplayNamesSpy.mock.calls[0][0].length).toBe(expectedNames.length);
  });

  test('should process unquoted lastname, firstname email format: Pitt, Brad Brad.Pitt@usd.de;', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: 'Pitt, Brad Brad.Pitt@usd.de;' });
    convertEmailList();
    expect(mockDisplayNamesSpy).toHaveBeenCalledTimes(1);
    expect(mockDisplayNamesSpy.mock.calls[0][0]).toEqual(['Brad Pitt']);
  });

  test('should process multiple unquoted lastname, firstname email entries', () => {
    mockGetElementByIdSpy.mockReturnValueOnce({ value: 'Pitt, Brad Brad.Pitt@usd.de;Knowles, Beyoncé Beyonce.Knowles@usd.de;Johnson, Dwayne Dwayne.Johnson@usd.de;' });
    convertEmailList();
    expect(mockDisplayNamesSpy).toHaveBeenCalledTimes(1);
    const expected = ['Brad Pitt', 'Beyoncé Knowles', 'Dwayne Johnson'];
    expect(sorted(mockDisplayNamesSpy.mock.calls[0][0])).toEqual(sorted(expected));
  });
});

describe('displayNames', () => {
  let querySelectorSpy;

  beforeEach(() => {
    document.body.innerHTML = '<ul id="resultList"></ul>';
    querySelectorSpy = jest.spyOn(document, 'querySelector').mockReturnValue({
      textContent: 'Interview List',
      scrollIntoView: jest.fn()
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    querySelectorSpy.mockRestore();
  });

  test('should escape user-provided HTML instead of injecting DOM nodes', () => {
    displayNames(['<img src=x onerror=alert(1)>']);

    const resultList = document.getElementById('resultList');
    expect(resultList.querySelector('img')).toBeNull();
    expect(resultList.textContent).toContain('<img');
  });

  test('should deduplicate equivalent names after normalization and keep the richer email variant', () => {
    displayNames(['john.doe@example.com', 'John Doe', 'Doe, John']);

    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(1);
    expect(resultList.textContent).toContain('John Doe');
    expect(resultList.textContent).toContain('@example.com');
  });

  test('should reset copy button states after rendering a new unselected list', () => {
    document.body.innerHTML = `
      <ul id="resultList"></ul>
      <button id="copyAllButton" disabled>Copy All</button>
      <button onclick="copySelected()">Copy Selected</button>
    `;
    const copySelectedButton = document.body.querySelector("button[onclick='copySelected()']");
    querySelectorSpy.mockImplementation((selector) => {
      if (selector === "button[onclick='copySelected()']") {
        return copySelectedButton;
      }

      return {
        textContent: 'Interview List',
        scrollIntoView: jest.fn()
      };
    });

    displayNames(['Jane Doe']);

    expect(document.getElementById('copyAllButton').hasAttribute('disabled')).toBe(false);
    expect(document.body.querySelector("button[onclick='copySelected()']").hasAttribute('disabled')).toBe(true);
  });
});

describe('filterAndDisplayDecline', () => {
  beforeEach(() => {
    // Mock DOM elements needed by displayNames
    document.body.innerHTML = '<ul id="resultList"></ul>';
    
    // Mock document.querySelector for scrollIntoView functionality
    document.querySelector = jest.fn().mockReturnValue({
      textContent: 'Interview List',
      scrollIntoView: jest.fn()
    });
  });

  afterEach(() => {
    // Clean up DOM
    document.body.innerHTML = '';
    jest.clearAllMocks();
  });

  test('should filter names with "Abgesagt" status', () => {
    const tsvData = 'Name\tOtherData\tStatus\nMustermann, Max\tSomeData\tZugesagt\nDoe, John\tSomeData\tAbgesagt\nSmith, Jane\tSomeData\tMit Vorbehalt';
    
    filterAndDisplayDecline(tsvData);
    
    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(1);
    expect(resultList.innerHTML).toContain('John Doe');
  });

  test('should filter names with "Abgelehnt" status', () => {
    const tsvData = 'Name\tOtherData\tStatus\nMustermann, Max\tSomeData\tZugesagt\nDoe, John\tSomeData\tAbgelehnt\nSmith, Jane\tSomeData\tMit Vorbehalt';
    
    filterAndDisplayDecline(tsvData);
    
    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(1);
    expect(resultList.innerHTML).toContain('John Doe');
  });

  test('should filter names with both "Abgesagt" and "Abgelehnt" status', () => {
    const tsvData = 'Name\tOtherData\tStatus\nMustermann, Max\tSomeData\tZugesagt\nDoe, John\tSomeData\tAbgesagt\nSmith, Jane\tSomeData\tAbgelehnt\nBrown, Bob\tSomeData\tMit Vorbehalt';
    
    filterAndDisplayDecline(tsvData);
    
    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(2);
    expect(resultList.innerHTML).toContain('John Doe');
    expect(resultList.innerHTML).toContain('Jane Smith');
  });

  test('should return empty list when no declined entries found', () => {
    const tsvData = 'Name\tOtherData\tStatus\nMustermann, Max\tSomeData\tZugesagt\nSmith, Jane\tSomeData\tMit Vorbehalt';
    
    filterAndDisplayDecline(tsvData);
    
    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(0);
  });

  test('should handle names without commas', () => {
    const tsvData = 'Name\tOtherData\tStatus\nMax Mustermann\tSomeData\tAbgesagt\nJane Smith\tSomeData\tAbgelehnt';
    
    filterAndDisplayDecline(tsvData);
    
    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(2);
    expect(resultList.innerHTML).toContain('Max Mustermann');
    expect(resultList.innerHTML).toContain('Jane Smith');
  });

  test('should skip empty rows and rows without names', () => {
    const tsvData = 'Name\tOtherData\tStatus\n\t\tAbgesagt\nDoe, John\tSomeData\tAbgelehnt\n\t\tAbgesagt';
    
    filterAndDisplayDecline(tsvData);
    
    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(1);
    expect(resultList.innerHTML).toContain('John Doe');
  });

  test('should skip rows with missing status column', () => {
    const tsvData = 'Name\tOtherData\tStatus\nDoe, John\tSomeData\nSmith, Jane\tSomeData\tAbgelehnt';
    
    filterAndDisplayDecline(tsvData);
    
    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(1);
    expect(resultList.innerHTML).toContain('Jane Smith');
  });

  test('should handle headerless TSV input without dropping the first declined row', () => {
    const tsvData = 'Doe, John\tSomeData\tAbgelehnt\nSmith, Jane\tSomeData\tMit Vorbehalt';

    filterAndDisplayDecline(tsvData);

    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(1);
    expect(resultList.innerHTML).toContain('John Doe');
  });

  test('should keep unquoted Last, First names in comma-separated decline filters', () => {
    const csvData = 'Name,OtherData,Status\nDoe, John,Abgelehnt\nSmith, Jane,Mit Vorbehalt';

    filterAndDisplayDecline(csvData);

    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(1);
    expect(resultList.innerHTML).toContain('John Doe');
  });
});

describe('status normalization', () => {
  test('should normalize casing and whitespace for status comparisons', () => {
    expect(normalizeStatusValue('  Mit   Vorbehalt  ')).toBe('mit vorbehalt');
    expect(statusMatches(' abgesagt ', 'Abgesagt')).toBe(true);
    expect(statusMatches('ZUGESAGT', 'Zugesagt')).toBe(true);
  });

  test('decline filtering should handle case and whitespace variants', () => {
    document.body.innerHTML = '<ul id="resultList"></ul><button id="copyAllButton"></button><button onclick="copySelected()"></button>';
    document.querySelector = jest.fn().mockReturnValue({
      textContent: 'Interview List',
      scrollIntoView: jest.fn()
    });

    const tsvData = 'Name\tOtherData\tStatus\nDoe, John\tSomeData\t abgelehnt \nSmith, Jane\tSomeData\tABGESAGT';

    filterAndDisplayDecline(tsvData);

    const resultList = document.getElementById('resultList');
    expect(resultList.children.length).toBe(2);
    expect(resultList.innerHTML).toContain('John Doe');
    expect(resultList.innerHTML).toContain('Jane Smith');
  });
});

describe('copyAllSorted', () => {
  let mockGetElementById;
  
  beforeEach(() => {
    // Mock document.getElementById to return our test data and notification element
    mockGetElementById = jest.spyOn(document, 'getElementById').mockImplementation((id) => {
      if (id === 'inputZugesagtData') {
        return { value: '' }; // Will be overridden in individual tests
      }
      if (id === 'copyNotification') {
        return {
          textContent: '',
          style: { display: 'none' },
          setAttribute: jest.fn()
        };
      }
      return null;
    });
    
    // Mock requestAnimationFrame
    global.requestAnimationFrame = jest.fn(cb => cb());
    global.setTimeout = jest.fn(cb => cb());
  });

  afterEach(() => {
    mockGetElementById.mockRestore();
    jest.clearAllMocks();
  });

  test('should group and sort names by status correctly', () => {
    const tsvData = 'Name\tOtherData\tStatus\nMustermann, Max\tSomeData\tZugesagt\nSmith, Jane\tSomeData\tMit Vorbehalt\nDoe, John\tSomeData\tAbgelehnt\nBrown, Bob\tSomeData\tKeine\nAlpha, Alice\tSomeData\tZugesagt';
    
    mockGetElementById.mockImplementation((id) => {
      if (id === 'inputZugesagtData') {
        return { value: tsvData };
      }
      if (id === 'copyNotification') {
        return {
          textContent: '',
          style: { display: 'none' },
          setAttribute: jest.fn()
        };
      }
      return null;
    });
    
    // Mock navigator.clipboard for this test
    const mockWriteText = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      writable: true,
      value: { writeText: mockWriteText }
    });
    
    copyAllSorted();
    
    expect(mockWriteText).toHaveBeenCalledTimes(1);
    
    const copiedText = mockWriteText.mock.calls[0][0];
    
    // Check the structure and content with counts
    expect(copiedText).toContain('---- Zugesagt (2) ----');
    expect(copiedText).toContain('---- Mit Vorbehalt (1) ----');
    expect(copiedText).toContain('---- Abgelehnt (1) ----');
    expect(copiedText).toContain('---- Keine (1) ----');
    
    // Check that names are properly formatted (flipped from "Last, First" to "First Last")
    expect(copiedText).toContain('Alice Alpha'); // Should be sorted first in Zugesagt
    expect(copiedText).toContain('Max Mustermann'); // Should be sorted second in Zugesagt
    expect(copiedText).toContain('Jane Smith');
    expect(copiedText).toContain('John Doe');
    expect(copiedText).toContain('Bob Brown');
  });

  test('should handle empty TSV data', () => {
    mockGetElementById.mockImplementation((id) => {
      if (id === 'inputZugesagtData') {
        return { value: '' };
      }
      if (id === 'copyNotification') {
        return {
          textContent: '',
          style: { display: 'none' },
          setAttribute: jest.fn()
        };
      }
      return null;
    });
    
    const mockWriteText = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      writable: true,
      value: { writeText: mockWriteText }
    });
    
    copyAllSorted();
    
    // Should not call clipboard write for empty data
    expect(mockWriteText).not.toHaveBeenCalled();
  });

  test('should include the first row when TSV data has no header', () => {
    const tsvData = 'Doe, John\tSomeData\tAbgelehnt\nAlpha, Alice\tSomeData\tZugesagt';

    mockGetElementById.mockImplementation((id) => {
      if (id === 'inputZugesagtData') {
        return { value: tsvData };
      }
      if (id === 'copyNotification') {
        return {
          textContent: '',
          style: { display: 'none' },
          setAttribute: jest.fn()
        };
      }
      return null;
    });

    const mockWriteText = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      writable: true,
      value: { writeText: mockWriteText }
    });

    copyAllSorted();

    const copiedText = mockWriteText.mock.calls[0][0];
    expect(copiedText).toContain('---- Zugesagt (1) ----');
    expect(copiedText).toContain('---- Abgelehnt (1) ----');
    expect(copiedText).toContain('Alice Alpha');
    expect(copiedText).toContain('John Doe');
  });

  test('should sanitize Copy ALL sorted section headers and formula-like names', () => {
    const tsvData = 'Name\tOtherData\tStatus\n=HYPERLINK\tSomeData\tZugesagt\nAlpha, Alice\tSomeData\tZugesagt';

    mockGetElementById.mockImplementation((id) => {
      if (id === 'inputZugesagtData') {
        return { value: tsvData };
      }
      if (id === 'copyNotification') {
        return {
          textContent: '',
          style: { display: 'none' },
          setAttribute: jest.fn()
        };
      }
      return null;
    });

    const mockWriteText = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      writable: true,
      value: { writeText: mockWriteText }
    });

    copyAllSorted();

    const copiedText = mockWriteText.mock.calls[0][0];
    expect(copiedText.split('\n')[0]).toBe("'---- Zugesagt (2) ----");
    expect(copiedText).toContain("'=HYPERLINK");
    expect(copiedText).toContain('Alice Alpha');
  });
});
