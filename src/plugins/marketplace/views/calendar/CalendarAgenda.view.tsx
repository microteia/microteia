import { CompositeFilter, Icon, MarkdownLink } from '@microteia/ui';
import { P } from './CalendarAgenda.styles';

/**
 * The month on the phone: the days that have something, one under the other, opening on today.
 *
 * Day columns need a wide screen and a pointer. There is no dragging here, and the card actions, which
 * appear on hover, stay in the full version: a tap opens the record the item came from, where its own
 * actions are. Everything shown comes from the same view model, so the two layouts cannot disagree.
 */
/* eslint-disable react-hooks/refs -- the view model exposes a ref only to hand to the DOM; nothing reads .current in render */
export function CalendarAgenda({ vm }) {
  return (
    <P.Page>
      <P.MonthNav>
        <P.NavButton onClick={() => vm.goToMonth(-1)} aria-label={vm.t('view.previous-month')}>
          <Icon name="arrowLeft" size={22} />
        </P.NavButton>
        <P.MonthLabel>{vm.monthLabel}</P.MonthLabel>
        <P.NavButton onClick={() => vm.goToMonth(1)} aria-label={vm.t('view.next-month')}>
          <Icon name="arrowRight" size={22} />
        </P.NavButton>
        <P.TodayButton onClick={vm.goToToday}>{vm.t('view.today')}</P.TodayButton>
      </P.MonthNav>

      <P.Scroller ref={vm.scrollerRef}>
        <P.Stats>
          {vm.statItems.map((stat) => (
            <P.Stat key={stat.key}>
              <P.StatValue $color={stat.color}>{stat.value}</P.StatValue>
              <P.StatLabel>{stat.label}</P.StatLabel>
            </P.Stat>
          ))}
        </P.Stats>

        <P.Filter>
          <CompositeFilter
            defs={vm.filter.defs}
            tokens={vm.filter.tokens}
            onChange={vm.filter.onChange}
            screenKey={vm.filter.screenKey}
            placeholder={vm.t('view.filter.placeholder')}
          />
        </P.Filter>

        {vm.agenda.length === 0 ? <P.Empty>{vm.t('view.agenda.empty-month')}</P.Empty> : null}

        {vm.agenda.map((day) => (
          <P.Day key={day.key} data-today={day.isToday ? 'true' : undefined}>
            <P.DayHeader $isToday={day.isToday}>
              <P.DayNumber>{day.dayNumber}</P.DayNumber>
              {day.weekday}
              {day.isToday ? <P.TodayTag>{vm.t('view.today')}</P.TodayTag> : null}
            </P.DayHeader>

            {day.items.length === 0 ? <P.Nothing>{vm.t('view.agenda.empty-day')}</P.Nothing> : null}

            {day.items.map(({ record }) => (
              <P.Item
                key={record.id}
                $color={vm.priorityColor(record)}
                $done={vm.isDone(record)}
                onClick={() => vm.openOrigin(record)}
              >
                {vm.cardSource(record) ? (
                  <P.Source $color={vm.cardSource(record).color}>
                    {vm.cardSource(record).icon ? <Icon name={vm.cardSource(record).icon} size={12} /> : null}
                    {vm.cardSource(record).label}
                  </P.Source>
                ) : null}

                <P.ItemTitle>{vm.cardTitle(record)}</P.ItemTitle>

                {vm.cardSubtitle(record).length > 0 ? (
                  <P.Line>
                    {vm.cardSubtitle(record).map((part) => (
                      <P.Part key={part.key} onClick={part.href ? vm.stopClick : undefined}>
                        {part.href ? <MarkdownLink href={part.href}>{part.text}</MarkdownLink> : part.text}
                      </P.Part>
                    ))}
                  </P.Line>
                ) : null}

                {record.hour ? <P.Line><Icon name="time" size={12} /> {record.hour}</P.Line> : null}

                {vm.cardItems(record).map((item) => (
                  <P.Line key={item.key}>
                    {item.href ? (
                      <span onClick={vm.stopClick}><MarkdownLink href={item.href}>{item.text}</MarkdownLink></span>
                    ) : item.text}
                  </P.Line>
                ))}

                <P.Badges>
                  <P.Badge $color={vm.statusBadge(record).color}>{vm.statusBadge(record).label}</P.Badge>
                  <P.Badge $color={vm.priorityBadge(record).color}>{vm.priorityBadge(record).label}</P.Badge>
                </P.Badges>

                {record.description ? <P.Description>{record.description}</P.Description> : null}
              </P.Item>
            ))}
          </P.Day>
        ))}
      </P.Scroller>
    </P.Page>
  );
}
