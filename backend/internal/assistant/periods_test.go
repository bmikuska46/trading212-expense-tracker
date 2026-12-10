package assistant

import (
	"testing"
	"time"
)

func TestLastYearOfALeapDayStaysInFebruary(t *testing.T) {
	february := monthPeriod(time.Date(2024, 2, 1, 0, 0, 0, 0, time.UTC))
	got, ok := previousPeriod(february, "last_year")
	want := monthPeriod(time.Date(2023, 2, 1, 0, 0, 0, 0, time.UTC))
	if !ok || got != want {
		t.Fatalf("February 2024 a year earlier: %+v, want %+v", got, want)
	}
	day := Period{From: "2024-02-29", To: "2024-02-29"}
	if got, ok := previousPeriod(day, "last_year"); !ok || got.From != "2023-02-28" || got.To != "2023-02-28" {
		t.Fatalf("29 February 2024 a year earlier: %+v", got)
	}
}
