import React, { useState, useEffect } from 'react';
import { Table as AntTable } from 'antd';
import EmptyState from '../common/EmptyState';

export const DEFAULT_PAGE_SIZE = 20;

/**
 * Tableau unique de l'application (Ant Design).
 *
 * - Paginé à 20 lignes par défaut (avec sélecteur 20, 50, 100, 200) pour un affichage instantané.
 * - Accepte paginated={false} si un affichage continu sans pagination est explicitement requis.
 * - `columns` accepte la forme courte `{ key, title, render, width, align }`.
 * - L'état vide passe par `EmptyState`.
 */
const Table = ({
  columns = [],
  data = [],
  onRowClick,
  rowKey = 'id',
  emptyIcon,
  emptyTitle,
  emptyDescription,
  pageSize = DEFAULT_PAGE_SIZE,
  paginated = true,
  size = 'small',
  className = '',
  ...rest
}) => {
  const [currentPage, setCurrentPage] = useState(1);
  const [currentPageSize, setCurrentPageSize] = useState(pageSize);

  useEffect(() => {
    setCurrentPageSize(pageSize);
    setCurrentPage(1);
  }, [pageSize]);

  const maxPage = Math.max(1, Math.ceil(data.length / currentPageSize));
  const safePage = Math.min(currentPage, maxPage);
  const showPagination = paginated && data.length > Math.min(pageSize, currentPageSize);

  return (
    <div className="overflow-x-auto custom-scrollbar">
      <AntTable
        columns={columns.map(c => ({
          title: c.title,
          dataIndex: c.key,
          key: c.key,
          width: c.width,
          align: c.align || 'left',
          render: c.render,
          ...c.antColumn,
        }))}
        dataSource={data}
        rowKey={rowKey}
        size={size}
        className={className}
        scroll={{ x: 'max-content' }}
        pagination={showPagination
          ? {
              current: safePage,
              pageSize: currentPageSize,
              showSizeChanger: true,
              pageSizeOptions: ['20', '50', '100', '200'],
              size: 'small',
              onChange: (page, nextSize) => {
                if (nextSize && nextSize !== currentPageSize) {
                  setCurrentPageSize(nextSize);
                  setCurrentPage(1);
                } else {
                  setCurrentPage(page);
                }
              },
              onShowSizeChange: (_, nextSize) => {
                setCurrentPageSize(nextSize);
                setCurrentPage(1);
              },
              showTotal: (total, range) => `${range[0]}-${range[1]} sur ${total}`,
            }
          : false}
        onRow={(record, index) => ({
          onClick: () => onRowClick?.(record, index),
          className: onRowClick ? 'clickable-row' : '',
        })}
        locale={{
          emptyText: <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} />,
        }}
        {...rest}
      />
    </div>
  );
};

export default Table;
