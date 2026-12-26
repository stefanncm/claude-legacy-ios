//
//  ViewController.m
//  ClaudePatcher
//
//  Created by Efimov.mg on 23/2/2026.
//
#import <objc/runtime.h>
#import "ViewController.h"
#import "PolyfillsLoader.h"
#import "LoadingOverlayView.h"

#import <WebKit/WebKit.h>

/// Number of modules the previous successful launch had to transpile — used to
/// turn the module counter into a real percentage on every launch but the first.
static NSString *const kModuleCountKey = @"LastModuleCount";

/// Set once the web content process has crashed on this device. While set,
/// safe-layout.js is injected to flatten nested CSS grids, which crash the
/// WebKit of older iOS releases (seen on 16.2). Kept across launches: the crash
/// comes from claude.ai's markup meeting the system WebKit, so it will recur.
static NSString *const kSafeLayoutKey = @"SafeLayoutMode";

/// Seconds without any module activity before the page is assumed to be ready.
static const NSTimeInterval kSettleAfterReadySignal = 0.3;
static const NSTimeInterval kSettleWithoutReadySignal = 6.0;
/// Claude paints seconds after the last module runs — on claude.ai the first text
/// appears around 15s in, far later than module activity settles, and much later
/// still on an older device. So a JS error logged along the way must not be called
/// a failure until the app has really had time to show something.
/// A module that failed to execute never registered its exports, so everything
/// importing it stays blocked — once activity stops there is nothing left to wait
/// for, and no paint is coming.
static const NSTimeInterval kSettleAfterModuleFailure = 2.5;
static const NSTimeInterval kMinimumElapsedBeforeErrorScreen = 30.0;
/// Hard stop: never keep the overlay up longer than this.
static const NSTimeInterval kLoadingTimeout = 60.0;
/// iOS kills the web content process under memory pressure. The first kill is
/// recovered from by reloading on our own; only a second one within this window
/// (the page is crashing as fast as it comes back) is shown to the user.
static const NSTimeInterval kRepeatedTerminationWindow = 120.0;

#pragma mark - Native tab bar

/// The Claude app's bottom bar: Chats, Projects, Code and Artifacts, with the
/// selected tab sitting in a soft rounded pill.
@interface CLTabBar : UIView
@property (nonatomic, copy) void (^onSelect)(NSInteger index);
@property (nonatomic, assign) NSInteger selectedIndex;
@end

@implementation CLTabBar {
    NSArray<UIButton *> *_buttons;
    UIView *_pill;
}

static UIImage *CLSymbol(NSArray<NSString *> *names) {
    UIImageSymbolConfiguration *config =
        [UIImageSymbolConfiguration configurationWithPointSize:19 weight:UIImageSymbolWeightMedium];
    for (NSString *name in names) {
        UIImage *image = [UIImage systemImageNamed:name withConfiguration:config];
        if (image) {
            return image;
        }
    }
    return nil;
}

- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        _selectedIndex = 0;
        _pill = [[UIView alloc] init];
        _pill.layer.cornerRadius = 20;
        _pill.backgroundColor = [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *tc) {
            return tc.userInterfaceStyle == UIUserInterfaceStyleDark
                ? [UIColor colorWithWhite:1 alpha:0.12] : [UIColor colorWithWhite:0 alpha:0.07];
        }];
        [self addSubview:_pill];

        // Outline icons, filled when selected — like the Claude app.
        NSArray<NSArray<NSString *> *> *icons = @[
            @[@"bubble.left.and.bubble.right", @"bubble.left"],                       // Chats
            @[@"square.stack", @"tray"],                                              // Projects
            @[@"chevron.left.forwardslash.chevron.right", @"chevron.left.slash.chevron.right"], // Code
            @[@"square.on.square", @"doc.on.doc"],                                    // Artifacts
        ];
        NSArray<NSArray<NSString *> *> *selectedIcons = @[
            @[@"bubble.left.and.bubble.right.fill", @"bubble.left.fill"],
            @[@"square.stack.fill", @"tray.fill"],
            @[@"chevron.left.forwardslash.chevron.right", @"chevron.left.slash.chevron.right"],
            @[@"square.fill.on.square.fill", @"doc.on.doc.fill"],
        ];
        NSArray<NSString *> *labels = @[@"Chats", @"Projects", @"Code", @"Artifacts"];
        NSMutableArray *buttons = [NSMutableArray array];
        for (NSUInteger i = 0; i < icons.count; i++) {
            // Custom, not System: a selected System button draws its own
            // highlight box, which would fight with the pill.
            UIButton *b = [UIButton buttonWithType:UIButtonTypeCustom];
            b.adjustsImageWhenHighlighted = NO;
            [b setImage:CLSymbol(icons[i]) forState:UIControlStateNormal];
            [b setImage:CLSymbol(selectedIcons[i]) forState:UIControlStateSelected];
            [b setImage:CLSymbol(selectedIcons[i]) forState:UIControlStateSelected | UIControlStateHighlighted];
            b.accessibilityLabel = labels[i];
            b.tag = (NSInteger)i;
            [b addTarget:self action:@selector(tapped:) forControlEvents:UIControlEventTouchUpInside];
            [self addSubview:b];
            [buttons addObject:b];
        }
        _buttons = buttons;
        [self updateColors];
    }
    return self;
}

- (void)layoutSubviews {
    [super layoutSubviews];
    // Buttons spread over the bar's top 50pt; the rest is the home indicator area.
    CGFloat inset = 28, height = 50;
    CGFloat slot = (self.bounds.size.width - inset * 2) / _buttons.count;
    for (UIButton *b in _buttons) {
        b.frame = CGRectMake(inset + slot * b.tag, 0, slot, height);
    }
    [self placePill];
}

- (void)placePill {
    UIButton *b = _buttons[(NSUInteger)_selectedIndex];
    _pill.frame = CGRectMake(CGRectGetMidX(b.frame) - 28, CGRectGetMidY(b.frame) - 20, 56, 40);
}

- (void)updateColors {
    for (UIButton *b in _buttons) {
        b.selected = b.tag == _selectedIndex;
        b.tintColor = b.selected ? UIColor.labelColor : UIColor.secondaryLabelColor;
    }
}

- (void)setSelectedIndex:(NSInteger)selectedIndex {
    if (selectedIndex == _selectedIndex) {
        return;
    }
    _selectedIndex = selectedIndex;
    [self updateColors];
    [UIView animateWithDuration:0.25 delay:0 usingSpringWithDamping:0.85 initialSpringVelocity:0
                        options:UIViewAnimationOptionBeginFromCurrentState
                     animations:^{ [self placePill]; } completion:nil];
}

- (void)tapped:(UIButton *)sender {
    UISelectionFeedbackGenerator *haptic = [[UISelectionFeedbackGenerator alloc] init];
    [haptic selectionChanged];
    if (self.onSelect) {
        self.onSelect(sender.tag);
    }
}

@end

@interface ViewController () <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, UIGestureRecognizerDelegate>

@property (nonatomic) IBOutlet WKWebView *webView;

@property (nonatomic, strong) LoadingOverlayView *loadingOverlay;
@property (nonatomic, strong) NSTimer *settleTimer;
@property (nonatomic, strong) NSDate *lastActivity;
@property (nonatomic, strong) NSDate *loadingStartedAt;
@property (nonatomic, assign) NSInteger modulesDone;
@property (nonatomic, assign) NSInteger modulesExpected;
@property (nonatomic, assign) NSInteger pendingScripts;
@property (nonatomic, assign) BOOL pageReady;
@property (nonatomic, assign) BOOL navigationFinished;
@property (nonatomic, copy, nullable) NSString *lastErrorMessage;
@property (nonatomic, copy, nullable) NSString *moduleFailure;
@property (nonatomic, assign) NSInteger errorCount;
@property (nonatomic, copy, nullable) NSString *siteBuild;
@property (nonatomic, assign) BOOL showingFailure;
@property (nonatomic, strong, nullable) NSDate *lastTerminationAt;
@property (nonatomic, strong) CLTabBar *tabBar;
@property (nonatomic, strong) NSLayoutConstraint *webViewAboveTabBar;
@property (nonatomic, strong) NSLayoutConstraint *webViewAboveSafeArea;
@property (nonatomic, assign) BOOL keyboardVisible;
@property (nonatomic, assign) BOOL sidebarOpen;
@property (nonatomic, strong, nullable) NSDate *lastSoftRefreshAt;
/// TEMPORARY (speed checks): native module evaluation since the last page change.
@property (nonatomic, assign) NSUInteger perfEvalCount;
@property (nonatomic, assign) NSUInteger perfDirectCount;
@property (nonatomic, assign) double perfEvalTotal;
@property (nonatomic, assign) double perfEvalMax;
@property (nonatomic, assign) double perfBytes;
@property (nonatomic, copy) NSString *perfPath;

@end

@implementation ViewController

/// Injects a bundled .js file as a document-start user script, in the order added.
- (void)injectScriptNamed:(NSString *)name {
    NSURL *scriptURL = [NSBundle.mainBundle URLForResource:name withExtension:@"js"];
    NSString *js = scriptURL
        ? [NSString stringWithContentsOfURL:scriptURL encoding:NSUTF8StringEncoding error:nil]
        : nil;
    if (js.length == 0) {
        NSLog(@"[inject] %@.js is missing from the bundle", name);
        return;
    }

    WKUserScript *userScript = [[WKUserScript alloc] initWithSource:js
                                                     injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                  forMainFrameOnly:YES];
    [_webView.configuration.userContentController addUserScript:userScript];
}

- (void)injectIOSVersion {
    NSOperatingSystemVersion version = [[NSProcessInfo processInfo] operatingSystemVersion];
    NSString *versionString = [NSString stringWithFormat:@"%ld.%ld",
                               (long)version.majorVersion,
                               (long)version.minorVersion];
    
    NSString *js = [NSString stringWithFormat:
                    @"window.iosVersion = %@;",
                    [self jsStringLiteral:versionString]];
    
    WKUserScript *script = [[WKUserScript alloc] initWithSource:js
                                                  injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                               forMainFrameOnly:YES];
    [_webView.configuration.userContentController addUserScript:script];
}

- (void)injectCustomCSS {
    NSString *css = @"button[data-testid='login-with-google'] { display: none !important; }"
    "button[data-testid='login-with-google'] + p { display: none !important; }"
    ".dframe-root[data-variant='web'][data-collapsed][data-hovering]:not([data-wco]) .dframe-sidebar-body { opacity: 1 !important; }";
    NSString *js = [NSString stringWithFormat:
                    @"(function(){"
                    "var s=document.createElement('style');"
                    "s.textContent=%@;"
                    "document.head.appendChild(s);"
                    "})()", [self jsStringLiteral:css]];
    WKUserScript *script = [[WKUserScript alloc] initWithSource:js
                                                  injectionTime:WKUserScriptInjectionTimeAtDocumentEnd
                                               forMainFrameOnly:YES];
    [_webView.configuration.userContentController addUserScript:script];
}

- (NSString *)jsStringLiteral:(NSString *)str {
    NSString *escaped = [str stringByReplacingOccurrencesOfString:@"\\" withString:@"\\\\"];
    escaped = [escaped stringByReplacingOccurrencesOfString:@"'" withString:@"\\'"];
    escaped = [escaped stringByReplacingOccurrencesOfString:@"\n" withString:@"\\n"];
    return [NSString stringWithFormat:@"'%@'", escaped];
}

- (void)viewDidLoad {
    [super viewDidLoad];

    self.view.backgroundColor = [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *tc) {
        return tc.userInterfaceStyle == UIUserInterfaceStyleDark
        ? [UIColor colorWithRed:31/255.0 green:31/255.0 blue:30/255.0 alpha:1.0]   // #1f1f1e
        : [UIColor colorWithRed:0xF8/255.0 green:0xF7/255.0 blue:0xF3/255.0 alpha:1.0];  // #F8F7F3
    }];

    UIRefreshControl *refreshControl = [[UIRefreshControl alloc] init];
    [refreshControl addTarget:self action:@selector(handleRefresh:) forControlEvents:UIControlEventValueChanged];
    _webView.scrollView.refreshControl = refreshControl;

    _webView.opaque = NO;
    _webView.backgroundColor = UIColor.clearColor;
    _webView.navigationDelegate = self;
    _webView.UIDelegate = self;
    _webView.scrollView.scrollEnabled = YES;

    [self.webView.configuration.userContentController addScriptMessageHandler:self name:@"patchScript"];
    [self.webView.configuration.userContentController addScriptMessageHandler:self name:@"loadingStatus"];
    [self.webView.configuration.userContentController addScriptMessageHandler:self name:@"download"];
    [self.webView.configuration.userContentController addScriptMessageHandler:self name:@"nativeLook"];

    [self.webView addObserver:self forKeyPath:@"estimatedProgress" options:0 context:NULL];
    [self.webView addObserver:self forKeyPath:@"URL" options:0 context:NULL];
    [self setUpTabBar];

    // TEMPORARY (design work): three-finger tap copies the page's layout outline.
    UITapGestureRecognizer *outline = [[UITapGestureRecognizer alloc] initWithTarget:self
                                                                              action:@selector(copyPageOutline)];
    outline.numberOfTouchesRequired = 3;
    outline.cancelsTouchesInView = NO;
    outline.delegate = self;
    [self.webView addGestureRecognizer:outline];

    //[self showLoadingOverlay];

    // Injecting the polyfills reads a few hundred files off disk, so give the
    // overlay a chance to reach the screen before blocking the main thread.
    dispatch_async(dispatch_get_main_queue(), ^{
        [self startLoading];
    });
}

- (void)dealloc {
    [_settleTimer invalidate];
    [_webView removeObserver:self forKeyPath:@"estimatedProgress"];
    [_webView removeObserver:self forKeyPath:@"URL"];
    [NSNotificationCenter.defaultCenter removeObserver:self];
}

- (void)startLoading {
    [self.loadingOverlay setStage:@"Preparing compatibility layer" detail:nil];

    // Pass UA-based browser checks before loading the first document. Keep the
    // iPad desktop identity; polyfills and transforms still use the real iOS version.
    BOOL useDesktopUserAgent = UIDevice.currentDevice.userInterfaceIdiom == UIUserInterfaceIdiomPad;
    _webView.customUserAgent = useDesktopUserAgent
        ? @"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15"
        : @"Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

    [self installUserScripts];

    [self.loadingOverlay setProgress:0.05 animated:YES];
    [self.loadingOverlay setStage:@"Connecting to claude.ai" detail:nil];

    [_webView loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"https://claude.ai"]]];
//    [_webView loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"http://192.168.1.136:3000"]]];
}

/// (Re)installs every document-start script. Safe to call again before a
/// reload: user scripts are replaced, script message handlers are kept.
- (void)installUserScripts {
    [_webView.configuration.userContentController removeAllUserScripts];
    [self injectIOSVersion];
    [self injectCustomCSS];
    [self injectScriptNamed:@"legacy-transpiler"];
    [self injectScriptNamed:@"patch"];
    [self injectScriptNamed:@"download-bridge"];
    [self injectScriptNamed:@"native-look"];
    if ([self isSafeLayoutEnabled]) {
        [self injectScriptNamed:@"safe-layout"];
    }
    [PolyfillsLoader injectPolyfillsIntoController:_webView.configuration.userContentController];
}

- (BOOL)isSafeLayoutEnabled {
    return [[NSUserDefaults standardUserDefaults] boolForKey:kSafeLayoutKey];
}

/// The grid crash is a bug in the system WebKit of older iOS; on iOS 17 and
/// later a web process kill is just memory pressure, so leave layout alone.
- (BOOL)canUseSafeLayout {
    return ![[NSProcessInfo processInfo] isOperatingSystemAtLeastVersion:(NSOperatingSystemVersion){17, 0, 0}];
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleDefault;
}

/// Pull to refresh. A full reload restarts claude.ai, which re-runs all of its
/// code — the same long wait as a cold launch. So the first pull only asks the
/// page to re-fetch its data (native-look.js); a second pull within 5 s, or a
/// page that never finished loading, gets the full reload.
- (void)handleRefresh:(UIRefreshControl *)refreshControl {
    NSDate *now = [NSDate date];
    BOOL secondPull = self.lastSoftRefreshAt && [now timeIntervalSinceDate:self.lastSoftRefreshAt] < 5.0;
    if (secondPull || !(self.pageReady || self.modulesDone > 0)) {
        self.lastSoftRefreshAt = nil;
        [_webView reload];
        return;
    }
    self.lastSoftRefreshAt = now;
    __weak typeof(self) weakSelf = self;
    [_webView evaluateJavaScript:@"window.__claudeLegacySoftRefresh ? window.__claudeLegacySoftRefresh() : false"
               completionHandler:^(id result, NSError *error) {
        typeof(self) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        if (![result isKindOfClass:NSNumber.class] || ![result boolValue]) {
            strongSelf.lastSoftRefreshAt = nil;
            [strongSelf.webView reload];
            return;
        }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.8 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [refreshControl endRefreshing];
        });
    }];
}

#pragma mark - Loading overlay

- (void)showLoadingOverlay {
    if (self.loadingOverlay.superview != nil) {
        return;
    }

    LoadingOverlayView *overlay = [[LoadingOverlayView alloc] initWithFrame:self.view.bounds];
    overlay.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [self.view addSubview:overlay];
    self.loadingOverlay = overlay;

    [overlay setStage:@"Starting" detail:nil];

    self.modulesExpected = [[NSUserDefaults standardUserDefaults] integerForKey:kModuleCountKey];
    [self resetLoadingProgress];
}

- (void)resetLoadingProgress {
    self.modulesDone = 0;
    self.pendingScripts = 0;
    self.pageReady = NO;
    self.navigationFinished = NO;
    self.showingFailure = NO;
    self.moduleFailure = nil;
    self.lastActivity = [NSDate date];
    self.loadingStartedAt = [NSDate date];

    [self.settleTimer invalidate];
    self.settleTimer = [NSTimer scheduledTimerWithTimeInterval:0.5
                                                        target:self
                                                      selector:@selector(checkIfSettled)
                                                      userInfo:nil
                                                       repeats:YES];
}

- (BOOL)isLoadingOverlayVisible {
    return self.loadingOverlay.superview != nil;
}

- (void)noteActivity {
    self.lastActivity = [NSDate date];
}

/// Dismisses the overlay once module activity has stopped, or after a hard timeout.
- (void)checkIfSettled {
    if (![self isLoadingOverlayVisible]) {
        [self.settleTimer invalidate];
        self.settleTimer = nil;
        return;
    }

    NSTimeInterval elapsed = [[NSDate date] timeIntervalSinceDate:self.loadingStartedAt];

    if (elapsed > kLoadingTimeout) {
        NSLog(@"[loading] timed out after %.0fs", kLoadingTimeout);
        // Out of time. If application code did run, the app is most likely just slow
        // — show it rather than accusing it of failing.
        if (self.pageReady || self.modulesDone > 0) {
            [self finishLoading];
        } else {
            [self showFailure:@"Claude is taking longer than expected to load."
                      details:[self errorDetails]];
        }
        return;
    }

    if (self.pendingScripts > 0) {
        return;
    }

    NSTimeInterval idle = [[NSDate date] timeIntervalSinceDate:self.lastActivity];
    if (self.pageReady) {
        if (idle >= kSettleAfterReadySignal) {
            [self finishLoading];
        }
        return;
    }

    // No ready signal from the page: wait until the navigation itself finished
    // and nothing has been transpiled for a while, then decide whether the page
    // simply had nothing to transpile or actually failed.
    if (!self.navigationFinished) {
        return;
    }

    // A module failed to execute, so the import graph is stuck: waiting for a paint
    // that cannot happen only delays telling the user. A late "ready" still cancels
    // this, see -handleLoadingStatus:.
    if (self.moduleFailure != nil && idle >= kSettleAfterModuleFailure) {
        [self showFailure:@"Claude could not be started on this iOS version."
                  details:[self errorDetails]];
        return;
    }

    if (idle < kSettleWithoutReadySignal) {
        return;
    }

    if (self.modulesDone == 0) {
        [self showFailure:@"The page loaded but no application code was executed."
                  details:@"No script was intercepted by the transpiler."];
        return;
    }

    if (self.lastErrorMessage != nil) {
        // Modules ran but nothing is on screen yet. Errors are common on the way up
        // and harmless — only conclude failure once the app has had long enough to
        // paint, and let a late "ready" cancel it (see -handleLoadingStatus:).
        if (elapsed >= kMinimumElapsedBeforeErrorScreen) {
            [self showFailure:@"Claude could not be started on this iOS version."
                      details:[self errorDetails]];
        }
        return;
    }

    [self finishLoading];
}

- (void)finishLoading {
    [self.settleTimer invalidate];
    self.settleTimer = nil;

    if (self.modulesDone > 0) {
        [[NSUserDefaults standardUserDefaults] setInteger:self.modulesDone forKey:kModuleCountKey];
    }

    [self.loadingOverlay setStage:@"Ready" detail:nil];
    [self.loadingOverlay setProgress:1.0 animated:YES];
    [self.loadingOverlay dismiss];
}

- (void)updateModuleProgress {
    if (![self isLoadingOverlayVisible]) {
        return;
    }

    float progress;
    if (self.modulesExpected > 0) {
        float ratio = MIN(1.0f, (float)self.modulesDone / (float)self.modulesExpected);
        progress = 0.28f + 0.67f * ratio;
    } else {
        // First launch: no estimate of the module count, approach 0.88 asymptotically.
        progress = 0.28f + 0.6f * (1.0f - expf(-(float)self.modulesDone / 30.0f));
    }
    [self.loadingOverlay setProgress:progress animated:YES];
}

- (NSString *)moduleStageText {
    if (self.modulesExpected > 0) {
        return [NSString stringWithFormat:@"Compiling modules · %ld/%ld",
                (long)MIN(self.modulesDone, self.modulesExpected), (long)self.modulesExpected];
    }
    if (self.modulesDone > 0) {
        return [NSString stringWithFormat:@"Compiling modules · %ld", (long)self.modulesDone];
    }
    return @"Compiling modules";
}

/// Turns the overlay into an error screen. Keeps the overlay up on purpose: a
/// failed load leaves a blank web view behind, which tells the user nothing.
- (void)showFailure:(NSString *)message details:(NSString *)details {
    [self showFailure:message details:details allowContinue:YES];
}

/// `allowContinue` NO hides "Continue anyway" — for failures where dismissing
/// the overlay would only reveal a dead, blank web view.
- (void)showFailure:(NSString *)message details:(NSString *)details allowContinue:(BOOL)allowContinue {
    if (![self isLoadingOverlayVisible]) {
        return;
    }

    NSLog(@"[loading] failed: %@ (%@)", message, details);

    self.showingFailure = YES;
    [self.settleTimer invalidate];
    self.settleTimer = nil;

    __weak typeof(self) weakSelf = self;
    [self.loadingOverlay showErrorWithMessage:message details:details retryHandler:^{
        [weakSelf reloadUnderOverlayWithStage:@"Connecting to claude.ai"];
    } continueHandler:allowContinue ? ^{
        typeof(self) strongSelf = weakSelf;
        [strongSelf.loadingOverlay dismiss];
    } : nil];
}

/// Puts the loading overlay up (or back into its loading state) and loads
/// claude.ai again. After the web content process died the web view may have
/// no URL left to reload, so fall back to a fresh request.
- (void)reloadUnderOverlayWithStage:(NSString *)stage {
    if ([self isLoadingOverlayVisible]) {
        [self.loadingOverlay resetToLoading];
    } else {
        [self showLoadingOverlay];
    }
    [self.loadingOverlay setStage:stage detail:nil];
    self.lastErrorMessage = nil;
    self.errorCount = 0;
    [self resetLoadingProgress];

    if (self.webView.URL != nil) {
        [self.webView reload];
    } else {
        [self.webView loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"https://claude.ai"]]];
    }
}

- (void)showFailureForError:(NSError *)error {
    NSString *details = error.userInfo[@"WKJavaScriptExceptionMessage"] ?: error.localizedDescription;
    [self showFailure:@"Could not load claude.ai." details:details];
}

/// claude.ai ships no version number, and its entry chunk is served as
/// `index-<hash>.js` with the hash changing on every deploy — so that hash is the
/// closest thing to a build identifier. The module file names already reach us
/// through the loading messages, so it is picked out of those.
- (void)noteSiteBuildFromFile:(NSString *)file {
    if (![file isKindOfClass:NSString.class] ||
        ![file hasPrefix:@"index-"] || ![file hasSuffix:@".js"]) {
        return;
    }

    NSUInteger prefix = @"index-".length;
    NSUInteger suffix = @".js".length;
    if (file.length <= prefix + suffix) {
        return;
    }

    NSString *build = [file substringWithRange:NSMakeRange(prefix, file.length - prefix - suffix)];
    if (build.length == 0 || [build isEqualToString:self.siteBuild]) {
        return;
    }

    self.siteBuild = build;
    [self.loadingOverlay setSiteBuild:build];
    NSLog(@"[loading] claude.ai build %@", build);
}

/// Remembers the first failure seen while loading; -checkIfSettled decides
/// whether it actually kept the page from starting.
- (void)recordErrorMessage:(NSString *)message {
    if (message.length == 0 || self.pageReady) {
        return;
    }
    NSLog(@"[loading] error while loading: %@", message);
    self.errorCount += 1;
    if (self.lastErrorMessage == nil) {
        self.lastErrorMessage = message;
    }
}

/// First error plus how many followed it — the rest are usually the same cause.
- (NSString *)errorDetails {
    if (self.lastErrorMessage == nil) {
        return nil;
    }
    if (self.errorCount > 1) {
        return [NSString stringWithFormat:@"%@\n\n+ %ld more error(s)",
                self.lastErrorMessage, (long)(self.errorCount - 1)];
    }
    return self.lastErrorMessage;
}

#pragma mark - KVO

- (void)observeValueForKeyPath:(NSString *)keyPath
                     ofObject:(id)object
                       change:(NSDictionary *)change
                      context:(void *)context {
    if ([keyPath isEqualToString:@"URL"]) {
        // Also fires for in-app (pushState) navigation, so the tab stays in sync.
        [self updateTabBarForURL];
        NSString *path = self.webView.URL.path ?: @"";
        if (![path isEqualToString:self.perfPath ?: @""]) {
            self.perfPath = path;
            self.perfEvalCount = 0;
            self.perfDirectCount = 0;
            self.perfEvalTotal = self.perfEvalMax = self.perfBytes = 0;
        }
        return;
    }
    if (![keyPath isEqualToString:@"estimatedProgress"]) {
        return;
    }
    if (![self isLoadingOverlayVisible] || self.modulesDone > 0) {
        return;
    }
    // The page fetch itself only accounts for the first quarter of the bar.
    [self.loadingOverlay setProgress:0.05f + 0.20f * self.webView.estimatedProgress animated:YES];
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView didStartProvisionalNavigation:(WKNavigation *)navigation {
    if ([self isLoadingOverlayVisible]) {
        [self.loadingOverlay setStage:@"Connecting to claude.ai" detail:webView.URL.host];
        [self noteActivity];
    }
}

- (void)webView:(WKWebView *)webView didCommitNavigation:(WKNavigation *)navigation {
    // A freshly loaded page has its sidebar closed, whatever the last one said.
    self.sidebarOpen = NO;
    [self updateTabBarForURL];

    if ([self isLoadingOverlayVisible] && self.modulesDone == 0) {
        [self.loadingOverlay setStage:@"Loading page" detail:webView.URL.path];
        [self noteActivity];
    }
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    [webView.scrollView.refreshControl endRefreshing];

    self.navigationFinished = YES;
    if ([self isLoadingOverlayVisible] && self.modulesDone == 0) {
        [self.loadingOverlay setStage:@"Starting Claude" detail:nil];
        [self.loadingOverlay setProgress:0.28 animated:YES];
    }
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [webView.scrollView.refreshControl endRefreshing];
    if (error.code != NSURLErrorCancelled) {
        [self showFailureForError:error];
    }
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [webView.scrollView.refreshControl endRefreshing];
    if (error.code != NSURLErrorCancelled) {
        [self showFailureForError:error];
    }
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    self.sidebarOpen = NO;
    [webView.scrollView.refreshControl endRefreshing];

    NSDate *now = [NSDate date];
    BOOL repeated = self.lastTerminationAt != nil &&
        [now timeIntervalSinceDate:self.lastTerminationAt] < kRepeatedTerminationWindow;
    self.lastTerminationAt = now;
    NSLog(@"[webview] content process terminated%@", repeated ? @" again" : @"");

    if (!self.isSafeLayoutEnabled && self.canUseSafeLayout) {
        // On older iOS the usual cause is WebKit crashing on claude.ai's nested
        // CSS grids, which happens on every load. Switch to the safe layout
        // for good and try again.
        NSLog(@"[webview] enabling safe layout mode");
        [[NSUserDefaults standardUserDefaults] setBool:YES forKey:kSafeLayoutKey];
        [self installUserScripts];
        [self reloadUnderOverlayWithStage:@"Switching to safe layout mode"];
        return;
    }

    if (!repeated) {
        // Usually a one-off jetsam kill: come back on our own instead of
        // making the user tap through an error screen.
        [self reloadUnderOverlayWithStage:@"Reloading after iOS freed memory"];
        return;
    }

    // Crashing again right after coming back: stop looping and let the user
    // decide. The web view behind the overlay is dead, so offer only Reload.
    if ([self isLoadingOverlayVisible]) {
        [self.loadingOverlay resetToLoading];
    } else {
        [self showLoadingOverlay];
    }
    [self showFailure:@"The web process stopped again — the device may be running out of memory. Closing other apps can help."
              details:self.isSafeLayoutEnabled ? @"Safe layout mode was on." : nil
        allowContinue:NO];
}

#pragma mark - Links and downloads

/// claude.ai's own pages stay in the app; anything else opens in Safari.
- (BOOL)isClaudeURL:(NSURL *)url {
    NSString *host = url.host.lowercaseString;
    if (host.length == 0) {
        return NO;
    }
    for (NSString *domain in @[@"claude.ai", @"anthropic.com", @"claudeusercontent.com"]) {
        if ([host isEqualToString:domain] || [host hasSuffix:[@"." stringByAppendingString:domain]]) {
            return YES;
        }
    }
    return NO;
}

- (void)webView:(WKWebView *)webView
decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction
decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    if (@available(iOS 14.5, *)) {
        if (navigationAction.shouldPerformDownload) {
            decisionHandler(WKNavigationActionPolicyDownload);
            return;
        }
    }

    NSURL *url = navigationAction.request.URL;
    NSString *scheme = url.scheme.lowercaseString;
    BOOL mainFrame = navigationAction.targetFrame == nil || navigationAction.targetFrame.isMainFrame;

    // Navigating the page itself to a file (location = blobUrl) would replace
    // claude.ai with the raw file; hand it to the download bridge instead.
    if (mainFrame && ([scheme isEqualToString:@"blob"] || [scheme isEqualToString:@"data"])) {
        NSString *js = [NSString stringWithFormat:
                        @"window.__claudeLegacyDownloadURL && window.__claudeLegacyDownloadURL(%@)",
                        [self jsStringLiteral:url.absoluteString]];
        [webView evaluateJavaScript:js completionHandler:nil];
        decisionHandler(WKNavigationActionPolicyCancel);
        return;
    }

    // mailto:, tel:, App Store links and the like belong to other apps.
    if (scheme.length > 0 &&
        ![@[@"http", @"https", @"about", @"blob", @"data", @"javascript"] containsObject:scheme]) {
        [UIApplication.sharedApplication openURL:url options:@{} completionHandler:nil];
        decisionHandler(WKNavigationActionPolicyCancel);
        return;
    }

    decisionHandler(WKNavigationActionPolicyAllow);
}

- (void)webView:(WKWebView *)webView
decidePolicyForNavigationResponse:(WKNavigationResponse *)navigationResponse
decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
    if (@available(iOS 14.5, *)) {
        BOOL attachment = NO;
        if ([navigationResponse.response isKindOfClass:NSHTTPURLResponse.class]) {
            NSString *disposition = [(NSHTTPURLResponse *)navigationResponse.response
                                     valueForHTTPHeaderField:@"Content-Disposition"];
            attachment = [disposition.lowercaseString hasPrefix:@"attachment"];
        }
        if (attachment || !navigationResponse.canShowMIMEType) {
            decisionHandler(WKNavigationResponsePolicyDownload);
            return;
        }
    }
    decisionHandler(WKNavigationResponsePolicyAllow);
}

- (void)webView:(WKWebView *)webView
navigationAction:(WKNavigationAction *)navigationAction
didBecomeDownload:(WKDownload *)download API_AVAILABLE(ios(14.5)) {
    download.delegate = self;
}

- (void)webView:(WKWebView *)webView
navigationResponse:(WKNavigationResponse *)navigationResponse
didBecomeDownload:(WKDownload *)download API_AVAILABLE(ios(14.5)) {
    download.delegate = self;
}

- (void)download:(WKDownload *)download
decideDestinationUsingResponse:(NSURLResponse *)response
suggestedFilename:(NSString *)suggestedFilename
completionHandler:(void (^)(NSURL *))completionHandler API_AVAILABLE(ios(14.5)) {
    NSURL *destination = [self downloadDestinationForName:suggestedFilename];
    objc_setAssociatedObject(download, @selector(downloadDidFinish:), destination, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    completionHandler(destination);
}

- (void)downloadDidFinish:(WKDownload *)download API_AVAILABLE(ios(14.5)) {
    NSURL *file = objc_getAssociatedObject(download, @selector(downloadDidFinish:));
    if (file) {
        [self shareDownloadedFile:file];
    }
}

- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)resumeData API_AVAILABLE(ios(14.5)) {
    [self showDownloadError:error.localizedDescription];
}

/// From download-bridge.js: { name, mime, data (base64) } or { name, error }.
- (void)handleDownloadMessage:(id)body {
    if (![body isKindOfClass:NSDictionary.class]) {
        return;
    }
    NSString *name = [body[@"name"] isKindOfClass:NSString.class] ? body[@"name"] : @"download";
    if ([body[@"error"] isKindOfClass:NSString.class]) {
        [self showDownloadError:body[@"error"]];
        return;
    }
    NSString *base64 = body[@"data"];
    NSData *data = [base64 isKindOfClass:NSString.class]
        ? [[NSData alloc] initWithBase64EncodedString:base64 options:NSDataBase64DecodingIgnoreUnknownCharacters]
        : nil;
    if (!data) {
        [self showDownloadError:@"The file could not be read."];
        return;
    }
    NSURL *destination = [self downloadDestinationForName:name];
    NSError *error = nil;
    if (![data writeToURL:destination options:NSDataWritingAtomic error:&error]) {
        [self showDownloadError:error.localizedDescription];
        return;
    }
    [self shareDownloadedFile:destination];
}

/// A fresh folder per download keeps the file's own name, even for repeats.
- (NSURL *)downloadDestinationForName:(NSString *)name {
    NSString *safe = [[name componentsSeparatedByCharactersInSet:
                       [NSCharacterSet characterSetWithCharactersInString:@"/\\:"]] componentsJoinedByString:@"_"];
    safe = [safe stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (safe.length == 0 || [safe hasPrefix:@"."]) {
        safe = [@"download" stringByAppendingString:safe];
    }
    NSURL *root = [[NSURL fileURLWithPath:NSTemporaryDirectory()] URLByAppendingPathComponent:@"Downloads"];
    NSURL *folder = [root URLByAppendingPathComponent:NSUUID.UUID.UUIDString];
    [NSFileManager.defaultManager createDirectoryAtURL:folder withIntermediateDirectories:YES attributes:nil error:NULL];
    return [folder URLByAppendingPathComponent:safe];
}

- (UIViewController *)topPresenter {
    UIViewController *top = self;
    while (top.presentedViewController && !top.presentedViewController.isBeingDismissed) {
        top = top.presentedViewController;
    }
    return top;
}

/// The share sheet offers Save to Files, AirDrop and "Open in" other apps.
- (void)shareDownloadedFile:(NSURL *)file {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIActivityViewController *sheet = [[UIActivityViewController alloc] initWithActivityItems:@[file]
                                                                            applicationActivities:nil];
        UIPopoverPresentationController *popover = sheet.popoverPresentationController;
        if (popover) { // iPad
            popover.sourceView = self.view;
            popover.sourceRect = CGRectMake(CGRectGetMidX(self.view.bounds), CGRectGetMidY(self.view.bounds), 1, 1);
            popover.permittedArrowDirections = 0;
        }
        [[self topPresenter] presentViewController:sheet animated:YES completion:nil];
    });
}

- (void)showDownloadError:(NSString *)reason {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Download failed"
                                                                       message:reason
                                                                preferredStyle:UIAlertControllerStyleAlert];
        [alert addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleCancel handler:nil]];
        [[self topPresenter] presentViewController:alert animated:YES completion:nil];
    });
}

#pragma mark - Tab bar

/// Phones only: on iPad claude.ai shows its desktop layout with a sidebar.
- (void)setUpTabBar {
    if (UIDevice.currentDevice.userInterfaceIdiom != UIUserInterfaceIdiomPhone) {
        return;
    }
    CLTabBar *bar = [[CLTabBar alloc] init];
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    bar.backgroundColor = self.view.backgroundColor;
    bar.hidden = YES; // shown once a signed-in page is up
    __weak typeof(self) weakSelf = self;
    bar.onSelect = ^(NSInteger index) { [weakSelf selectTab:index]; };
    [self.view addSubview:bar];
    self.tabBar = bar;

    // The storyboard pins the web view to the safe area bottom; end it at the
    // tab bar instead, and fall back to the safe area when the bar is hidden.
    for (NSLayoutConstraint *c in self.view.constraints) {
        if ((c.firstItem == self.webView && c.firstAttribute == NSLayoutAttributeBottom) ||
            (c.secondItem == self.webView && c.secondAttribute == NSLayoutAttributeBottom)) {
            c.active = NO;
        }
    }
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    self.webViewAboveTabBar = [self.webView.bottomAnchor constraintEqualToAnchor:bar.topAnchor];
    self.webViewAboveSafeArea = [self.webView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor];
    [NSLayoutConstraint activateConstraints:@[
        [bar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [bar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [bar.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
        [bar.topAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-50],
        self.webViewAboveSafeArea,
    ]];

    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(keyboardWillShow:)
                                               name:UIKeyboardWillShowNotification object:nil];
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(keyboardWillHide:)
                                               name:UIKeyboardWillHideNotification object:nil];
}

static NSString *const kTabPaths[] = { @"/new", @"/projects", @"/code", @"/artifacts" };

- (NSInteger)tabIndexForPath:(NSString *)path {
    if ([path hasPrefix:@"/project"]) return 1;
    if ([path hasPrefix:@"/code"]) return 2;
    if ([path hasPrefix:@"/artifacts"]) return 3;
    return 0;
}

/// Sign-in and onboarding pages get no tab bar.
- (BOOL)isAppPath:(NSString *)path {
    for (NSString *prefix in @[@"/login", @"/logout", @"/magic-link", @"/onboarding", @"/sso", @"/invite"]) {
        if ([path hasPrefix:prefix]) {
            return NO;
        }
    }
    return YES;
}

- (void)updateTabBarForURL {
    if (!self.tabBar) {
        return;
    }
    NSURL *url = self.webView.URL;
    NSString *path = url.path.length ? url.path : @"/";
    BOOL show = [self isClaudeURL:url] && [self isAppPath:path] && !self.keyboardVisible && !self.sidebarOpen;
    self.tabBar.selectedIndex = [self tabIndexForPath:path];
    [self setTabBarShown:show];
}

- (void)setTabBarShown:(BOOL)show {
    if (self.tabBar.hidden == !show) {
        return;
    }
    self.tabBar.hidden = !show;
    self.webViewAboveSafeArea.active = !show;
    self.webViewAboveTabBar.active = show;
}

- (void)selectTab:(NSInteger)index {
    NSString *js = [NSString stringWithFormat:
                    @"window.__claudeLegacyNavigate ? window.__claudeLegacyNavigate(%@) : location.assign(%@)",
                    [self jsStringLiteral:kTabPaths[index]], [self jsStringLiteral:kTabPaths[index]]];
    [self.webView evaluateJavaScript:js completionHandler:nil];
    self.tabBar.selectedIndex = index;
}

- (void)keyboardWillShow:(NSNotification *)note {
    self.keyboardVisible = YES;
    [self setTabBarShown:NO];
}

- (void)keyboardWillHide:(NSNotification *)note {
    self.keyboardVisible = NO;
    // Bring the tab bar back a moment later: tapping Send dismisses the
    // keyboard first, and resizing the page in that same instant would move
    // the button away before the tap lands.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.45 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        if (!self.keyboardVisible) {
            [self updateTabBarForURL];
        }
    });
}

#pragma mark - Page outline (temporary, for design work)

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer
shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)other {
    return YES;
}

- (void)copyPageOutline {
    if ([self topPresenter] != self) {
        return;
    }
    NSString *appPerf = [NSString stringWithFormat:@"App: %lu modules ran in the page directly; %lu went through the app (%.1f MB, %.1f s in total, slowest %.0f ms) since opening this page. Build %@.",
                         (unsigned long)self.perfDirectCount, (unsigned long)self.perfEvalCount, self.perfBytes / 1048576.0,
                         self.perfEvalTotal / 1000, self.perfEvalMax, NSBundle.mainBundle.infoDictionary[@"CFBundleVersion"]];
    [self.webView evaluateJavaScript:@"(window.__claudeLegacyPerf ? window.__claudeLegacyPerf() + '\\n' : '') + (window.__claudeLegacyOutline ? window.__claudeLegacyOutline() : '')"
                   completionHandler:^(id result, NSError *error) {
        NSString *outline = [result isKindOfClass:NSString.class]
            ? [NSString stringWithFormat:@"%@\n%@", appPerf, result] : @"";
        NSString *message;
        if (outline.length) {
            UIPasteboard.generalPasteboard.string = outline;
            message = @"The layout of this screen was copied. Paste it in your chat with Claude.";
        } else {
            message = error.localizedDescription ?: @"Nothing to copy yet.";
        }
        UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Page structure"
                                                                       message:message
                                                                preferredStyle:UIAlertControllerStyleAlert];
        [alert addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleCancel handler:nil]];
        [self presentViewController:alert animated:YES completion:nil];
    }];
}

#pragma mark - WKUIDelegate

/// target="_blank" links and window.open(). WKWebView drops them unless the
/// app opens them somewhere: claude.ai pages load here, other sites in Safari.
- (WKWebView *)webView:(WKWebView *)webView
createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
   forNavigationAction:(WKNavigationAction *)navigationAction
        windowFeatures:(WKWindowFeatures *)windowFeatures {
    NSURL *url = navigationAction.request.URL;
    if (url == nil || url.absoluteString.length == 0) {
        return nil;
    }
    if ([url.scheme.lowercaseString isEqualToString:@"blob"] || [url.scheme.lowercaseString isEqualToString:@"data"]) {
        NSString *js = [NSString stringWithFormat:
                        @"window.__claudeLegacyDownloadURL && window.__claudeLegacyDownloadURL(%@)",
                        [self jsStringLiteral:url.absoluteString]];
        [webView evaluateJavaScript:js completionHandler:nil];
    } else if ([self isClaudeURL:url]) {
        [webView loadRequest:navigationAction.request];
    } else if ([@[@"http", @"https"] containsObject:url.scheme.lowercaseString]) {
        [UIApplication.sharedApplication openURL:url options:@{} completionHandler:nil];
    }
    return nil;
}

// Without these, alert()/confirm() calls from the page are dropped silently.
- (void)webView:(WKWebView *)webView runJavaScriptAlertPanelWithMessage:(NSString *)message
initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))completionHandler {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:nil message:message
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleCancel
                                            handler:^(UIAlertAction *a) { completionHandler(); }]];
    [[self topPresenter] presentViewController:alert animated:YES completion:nil];
}

- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message
initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))completionHandler {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:nil message:message
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Cancel" style:UIAlertActionStyleCancel
                                            handler:^(UIAlertAction *a) { completionHandler(NO); }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault
                                            handler:^(UIAlertAction *a) { completionHandler(YES); }]];
    [[self topPresenter] presentViewController:alert animated:YES completion:nil];
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message
{
    if ([message.name isEqualToString:@"loadingStatus"]) {
        [self handleLoadingStatus:message.body];
        return;
    }

    if ([message.name isEqualToString:@"download"]) {
        [self handleDownloadMessage:message.body];
        return;
    }

    // From native-look.js: the sidebar has its own bottom bar (settings,
    // Search, compose), so the tab bar steps aside while it is open.
    if ([message.name isEqualToString:@"nativeLook"] && [message.body isKindOfClass:NSDictionary.class]) {
        id open = message.body[@"sidebarOpen"];
        if ([open isKindOfClass:NSNumber.class]) {
            self.sidebarOpen = [open boolValue];
            [self updateTabBarForURL];
        }
        return;
    }

    if (![message.name isEqualToString:@"patchScript"]) {
        return;
    }

    NSString *code = message.body;
    NSString *file = nil;
    if ([message.body isKindOfClass:NSDictionary.class]) {
        code = message.body[@"code"];
        file = message.body[@"file"];

        // Already run in the page by patch.js (direct eval): just count it.
        if ([message.body[@"ran"] boolValue]) {
            [self noteActivity];
            [self noteSiteBuildFromFile:file];
            self.modulesDone += 1;
            self.perfDirectCount += 1;
            if ([self isLoadingOverlayVisible]) {
                [self.loadingOverlay setStage:[self moduleStageText] detail:file];
                [self updateModuleProgress];
            }
            return;
        }
    }
    if (![code isKindOfClass:NSString.class]) {
        return;
    }

    [self noteActivity];
    [self noteSiteBuildFromFile:file];
    if ([self isLoadingOverlayVisible]) {
        self.pendingScripts += 1;
        [self.loadingOverlay setStage:[self moduleStageText] detail:file];
    }

    NSString *wrapped = [NSString stringWithFormat:@"%@\n;'ok'", code];
    CFAbsoluteTime evalStart = CFAbsoluteTimeGetCurrent();
    self.perfBytes += code.length;

    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:wrapped completionHandler:^(id res, NSError *err) {
        double ms = (CFAbsoluteTimeGetCurrent() - evalStart) * 1000;
        weakSelf.perfEvalCount += 1;
        weakSelf.perfEvalTotal += ms;
        weakSelf.perfEvalMax = MAX(weakSelf.perfEvalMax, ms);
        if (err) {
            // Log the file, not the code: modules can be megabytes of source.
            NSLog(@"[evaluateJavaScript]: fail %@", file ?: @"module");
        } else {
            NSLog(@"[evaluateJavaScript]: success"); // always return a serializable value
        }

        typeof(self) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        if (err) {
            NSString *reason = err.userInfo[@"WKJavaScriptExceptionMessage"] ?: err.localizedDescription;
            NSString *detail = [NSString stringWithFormat:@"%@: %@", file ?: @"module", reason];
            [strongSelf recordErrorMessage:detail];
            if (strongSelf.moduleFailure == nil) {
                strongSelf.moduleFailure = detail;
            }
        }
        [strongSelf noteActivity];
        strongSelf.modulesDone += 1;
        if ([strongSelf isLoadingOverlayVisible]) {
            strongSelf.pendingScripts = MAX(0, strongSelf.pendingScripts - 1);
            [strongSelf.loadingOverlay setStage:[strongSelf moduleStageText] detail:file];
            [strongSelf updateModuleProgress];
        }
    }];
}

- (void)handleLoadingStatus:(id)body {
    if (![body isKindOfClass:NSDictionary.class] || ![self isLoadingOverlayVisible]) {
        return;
    }

    NSString *stage = body[@"stage"];
    NSString *file = body[@"file"];

    if ([stage isEqualToString:@"boot"]) {
        [self noteActivity];
        [self.loadingOverlay setStage:@"Patching JavaScript engine" detail:nil];
    } else if ([stage isEqualToString:@"download"]) {
        [self noteActivity];
        [self noteSiteBuildFromFile:file];
        [self.loadingOverlay setStage:self.modulesDone > 0 ? [self moduleStageText] : @"Downloading modules"
                              detail:file];
    } else if ([stage isEqualToString:@"ready"]) {
        self.pageReady = YES;
        if (self.showingFailure) {
            // The page rendered after all, so the error screen was premature.
            NSLog(@"[loading] page became ready after the error screen — dismissing it");
            [self finishLoading];
        }
    } else if ([stage isEqualToString:@"error"]) {
        NSString *jsMessage = [body[@"message"] isKindOfClass:NSString.class] ? body[@"message"] : @"Unknown JavaScript error";
        [self recordErrorMessage:jsMessage];
        if ([body[@"fatal"] boolValue]) {
            [self showFailure:@"Claude could not be started on this iOS version."
                      details:jsMessage];
        }
    }
}

@end
