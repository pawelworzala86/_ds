# TODO: debugger _DS w VS Code

## Stan obecny

- `--debug` zachowuje konsolowe breakpointy `debugger;`.
- `--debug-dap` dodaje punkty kontrolne dla instrukcji, zapisuje lokalizacje w `.dsdbg` i uruchamia program przez adapter DAP.
- Rozszerzenie VS Code obsługuje breakpointy z marginesu, F5, F10/F11/Shift+F11, kontynuację, żądanie pauzy oraz podstawowe zakresy argumentów/lokalnych/globalnych.
- Pierwsza wersja pokazuje tylko bieżącą ramkę, a wartości agregatów jako tekst. Nadal używa promptu `getchar()` i znacznika na stdout; nazwany potok oraz inspekcja pamięci/stosu pozostają do wdrożenia.

## Cel

Debugowanie z VS Code podobne w obsłudze do C++: F5 uruchamia program, kliknięcie w marginesie ustawia breakpoint, a panel Debug pokazuje bieżącą linię, stos wywołań i zmienne. Nie oznacza to użycia debuggera C++ — _DS potrzebuje własnego adaptera i metadanych.

## Plan prac

### 1. Metadane debugowania z kompilatora

- [x] Zdefiniować format pliku symboli, np. `.dsdbg`, generowanego obok EXE tylko w kompilacji debugowej.
- [x] Zapisać mapowanie plik źródłowy + linia → wykonywalne punkty zatrzymania; linie bez kodu są zgłaszane jako nieprawidłowe.
- [ ] Zapisać nazwy funkcji, parametry, zakresy widoczności zmiennych, nazwy po manglingu i lokalizacje wartości w globalnej pamięci, stosie lub polach obiektu.
- [ ] Dodać do tabeli typów informacje potrzebne do odczytu wartości: typ skalarny, układ klas, tablice, tekst i dynamiczny JSON.
- [ ] Powiązać etykiety/offsety wygenerowanego kodu z adresami w EXE. Obecny interfejs assemblera zwraca bajty EXE, więc trzeba też udostępnić mapę symboli lub osobny wynik kompilacji z tymi danymi.
- [ ] Dołączyć ścieżkę i sumę kontrolną źródeł, by wykrywać uruchomienie EXE z niepasującymi plikami.

### 2. Sterowanie zatrzymanym programem

- [ ] Zastąpić prompt `getchar()` protokołem komunikacji między procesem a adapterem; nie używać stdout aplikacji jako kanału protokołu.
- [ ] Dodać lokalny kanał sterowania, np. nazwany potok Windows, z handshake'em, wersją protokołu i jawnymi błędami połączenia.
- [ ] Wstawiać punkty kontrolne w kompilowanym kodzie przed instrukcjami, w warunkach pętli oraz przy wejściu/wyjściu z funkcji. (Obecnie: przed instrukcjami.)
- [x] Obsłużyć komendy kontynuacji, krokowania i zakończenia procesu oraz zdarzenia zatrzymania z identyfikatorem wątku i punktem źródłowym.
- [ ] Ustalić semantykę `pause`: kooperacyjne zatrzymanie na następnym punkcie kontrolnym nie przerwie długiego wywołania natywnego ani blokującego I/O. Natychmiastowe zatrzymanie wymagałoby dodatkowej obsługi Windows Debug API.
- [ ] Zapewnić, że zwykła kompilacja nie dodaje debugowego kodu ani zależności runtime.

### 3. Adapter Debug Adapter Protocol (DAP) i rozszerzenie VS Code

- [x] Dodać adapter DAP dla typu debugowania `_DS`, uruchamiający EXE i łączący się z jego kanałem sterowania.
- [x] Obsłużyć co najmniej `initialize`, `launch`, `configurationDone`, `setBreakpoints`, `threads`, `stackTrace`, `scopes`, `variables`, `continue`, `next`, `stepIn`, `stepOut`, `pause` i `disconnect`.
- [x] Mapować breakpointy z marginesu edytora na punkty z `.dsdbg`; potwierdzać breakpointy nieosiągalne lub nieprawidłowe przez odpowiedź DAP.
- [x] Dodać konfigurację uruchamiania do `.vscode/launch.json` oraz instrukcję kompilacji debugowej.
- [ ] Później dodać breakpointy warunkowe, warunki trafień, logpointy, podgląd wartości i ewaluację wyrażeń.

### 4. Stos wywołań i zmienne

- [ ] Udostępnić ramki stosu dla aktualnego wątku, w tym funkcję, argumenty i źródłową linię wywołania.
- [ ] Zwracać zakresy DAP `Locals`, `Arguments`, `Globals` i — w metodach — `this`.
- [ ] Odczytywać wartości według metadanych lokalizacji, nie przez generowanie `console.log` dla każdej zmiennej.
- [ ] Obsłużyć zmienne o tej samej nazwie w zagnieżdżonych zakresach oraz ich czas życia.
- [ ] Udostępniać obiekty i tablice przez uchwyty `variablesReference`, aby można było rozwijać pola i elementy w panelu Variables.
- [ ] Opcjonalnie dodać edycję wartości oraz ograniczoną ewaluację wyrażeń; nie wykonywać dowolnego kodu w procesie debugowanym bez ustalonej semantyki.

### 5. Wątki, testy i niezawodność

- [ ] Obsłużyć wątki funkcji `async`: stabilne identyfikatory wątków, osobne stosy i lokalne zmienne oraz uzgodnioną politykę zatrzymywania pozostałych wątków.
- [ ] Zapewnić spójny podgląd pamięci przy zatrzymaniu; określić, czy breakpoint zatrzymuje tylko jeden wątek, czy cały proces.
- [ ] Dodać testy integracyjne DAP: breakpoint przed linią, kontynuacja, krok nad/wejście/wyjście, stos, parametry, zmienne lokalne, shadowing, klasy, tablice, importy i wiele wątków.
- [ ] Testować błędne/nieaktualne metadane, zakończenie procesu, utratę połączenia i breakpointy w liniach bez kodu.
- [ ] Sprawdzić, że wynik programu i zachowanie kompilacji bez debuggera pozostają bez zmian.

## Kryteria ukończenia pierwszego użytecznego MVP

- Użytkownik może uruchomić program przez F5 i ustawić breakpoint w marginesie VS Code bez dodawania `debugger;` do źródła.
- Program zatrzymuje się przed wskazaną instrukcją, a VS Code pokazuje poprawną linię, ramkę stosu, argumenty i lokalne zmienne.
- F5 wznawia działanie, F10 wykonuje krok nad instrukcją, F11 wchodzi do funkcji, a Shift+F11 wychodzi z niej.
- Breakpointy i zmienne działają także w funkcjach oraz zagnieżdżonych zakresach; niepoprawne breakpointy są oznaczane jako niezweryfikowane.
- Kompilacja i uruchomienie bez debugowania nie wymagają adaptera i zachowują dotychczasowe działanie.
